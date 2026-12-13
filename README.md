# Meetline

Browser-first video meetings. Open a link, no account, no download. Built to the `video-calling-platform` skill and its `architecture.md`.

**What works today**

- Create a meeting in one click; get a code (`abc-defg-hjk`) and an invite link. Join as a guest with just a name.
- Waiting room (on by default), optional password, lock, mute, remove, promote to co-host, end for everyone. The host leaving does not end the meeting, and a co-host takes over moderation while the host is away.
- Pre-meeting screen: live camera preview, microphone level meter, device pickers, "join with camera off", clear permission and device-in-use messages.
- In the meeting: video grid with active-speaker highlight and role labels, screen share, text chat (not stored), device switching, connection-quality indicator with a copyable report (no IP addresses), picture-in-picture and full screen where the browser supports them, reconnect handling, keyboard shortcuts (`M`, `V`).
- **Optional end-to-end encryption** (key lives in the link's `#` fragment, never sent to a server). Verified with a wrong-key client, see Verification.
- Free-plan limits enforced by the server: one-to-one up to 24 h; groups of up to 8 for 60 min; 720p. A warning appears 5 minutes before the limit and a background worker ends the meeting at it.
- Dark and light themes, WCAG 2.2 AA (automated), right-to-left layout, Arabic and Hindi names and chat, phone layout.
- Pricing, help (with a real in-browser diagnostics tool), settings, security, privacy and terms pages.
- **An Android app** (`android/`, builds to an APK): a small native shell around this web app. See "Android app" below.

**Not built** (hidden, not faked): accounts and sign-in, Premium plans and billing (the pricing page says "not yet available"), recording, a separate "host link" for a second device, UI translations (the layout is RTL-ready but strings are English only), invites by email/SMS, a native iOS app.

## Run it

### Option A: Docker (demo, one machine)

```bash
docker compose up --build        # Postgres, Redis, LiveKit, migrations, web, worker
# open http://localhost:3000
```

The compose file uses throwaway credentials and a shared rate-limit bucket. **It is for local demos only.** *(The Dockerfile and compose file were written but could not be built in the environment this was developed in. See "Not verified".)*

### Android app (APK)

```bash
android/build-apk.sh https://meet.example.com    # needs the packages listed in android/README.md
# -> android/build/meetline.apk   (or run it without an address: the app then asks on first launch)
```

The APK is a thin shell: the server still has to be hosted somewhere your phone can reach over **HTTPS**. Full details, install steps, security rules and limits are in `android/README.md`. **The APK has been built, signed and audited, but never installed or run on a phone or emulator.**

### Option B: from source

Requires Node 22+, PostgreSQL 16, Redis 7 and a `livekit-server` binary (1.13.11 was used).

```bash
docker compose up -d postgres redis livekit     # or run your own
cp .env.example .env.local                      # then edit; see the table below
npm ci
npm run migrate
npm run dev                                     # web on :3000
npm run worker                                  # in a second terminal
```

Local LiveKit without Docker: `livekit-server --config infra/livekit.dev.yaml` (its webhook points at `localhost:3000`).
Camera and microphone need a secure context: `http://localhost` qualifies, a LAN IP over plain `http` does not. Use HTTPS for anything else.

## Configuration

Validated at startup (`src/instrumentation.ts`); a bad value stops the server with one message listing every problem.

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL`, `REDIS_URL` | yes | |
| `LIVEKIT_URL` | yes | Server-to-server URL. `ws(s)://` or `http(s)://`. |
| `LIVEKIT_PUBLIC_URL` | no | What browsers connect to, if different. Also feeds the CSP `connect-src`. |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | yes | Secret must be 32+ characters. One LiveKit project per app and environment (architecture invariant 10). |
| `APP_ORIGIN` | yes | Exact public origin. CSRF checks compare the `Origin` header to it. |
| `TRUSTED_IP_HEADER` | **production** | Header your reverse proxy or CDN **overwrites** with the real client IP (`cf-connecting-ip`, `x-real-ip`, `x-forwarded-for`). See Security. |
| `TRUSTED_PROXY_HOPS` | no | For list headers: how many trusted proxies append to it (default 1). |
| `INSECURE_SHARED_IP_BUCKET` | no | `true` lets production start without `TRUSTED_IP_HEADER` (all clients then share one rate-limit bucket). Local testing only. |
| `METRICS_TOKEN` | no | Enables `GET /api/metrics` (Prometheus) behind a bearer token. Otherwise it returns 404. |
| `CONTACT_EMAIL` | no | Shown for "Report abuse" and vulnerability reports. |
| `RETENTION_DAYS` | no | Days to keep ended meetings and participant names. Default 30. |
| `DIAG_STUN_URLS`, `DIAG_TURN_URLS`, `DIAG_TURN_SECRET` | no | Let the diagnostics page test STUN and TURN (coturn `use-auth-secret` credentials). |

## How it is put together

```
Browser ──HTTPS──▶ Next.js (pages + route handlers) ──▶ PostgreSQL   decides who may be in a meeting
   │                         │  └──▶ Redis                rate limits (fail closed)
   │                         └──▶ LiveKit (server API)     create room, remove, mute, delete
   └─────WebRTC (SRTP)─────────────▶ LiveKit SFU ──webhooks──▶ /api/webhooks/livekit
Worker: outbox retries · reconcile with LiveKit · plan time limits · retention  (one leader via advisory lock)
```

`src/server/domain.ts` and `use-cases.ts` hold the rules and import nothing but each other and pure helpers; `adapters/` talk to Postgres, Redis and LiveKit; route handlers only parse, call one use case and map the result. Client code reaches the media server only through `src/features/rtc/session.ts`.

The ten invariants in `architecture.md` and where they live:

| # | Invariant | Enforced in | Tested by |
|---|---|---|---|
| 1 | PostgreSQL decides who may be in a meeting | `use-cases.ts` (`joinMeeting`, `moderate`) | integration |
| 2 | No admission, no token | `joinMeeting` | integration, API, E2E (waiting room) |
| 3 | A token is not proof of permission | `handleMediaEvent` + `judge`, LiveKit `auto_create: false` | integration (replay), API (replay) |
| 4 | Access closes first, then the outbox | `moderate` + `adapters/outbox-worker.ts` | integration, E2E (remove) |
| 5 | No network call under a DB lock | use cases return, then call media | code structure |
| 6 | Webhooks may be duplicated, late or lost | `media_events` dedupe, `session_at` ordering, reconcile | integration |
| 7 | Media never passes through the web app | route handlers carry no media | structure |
| 8 | Only `features/rtc` and `adapters/` import LiveKit | n/a | `test/unit/architecture.test.ts` |
| 9 | Room = meeting UUID, identity = participant UUID | `adapters/token.ts` | integration |
| 10 | One LiveKit project per app and environment | `reconcile` deletes unknown rooms | API (rogue room is deleted) |

### What was added to the reference code

Meeting creation, lookup, roster, lock/waiting-room update, mute and role-sync through the outbox, co-host takeover, plan clocks (`started_at`, `max_minutes`), the housekeeping job, all HTTP routes, the worker, the whole UI. Changes to existing reference logic are small and listed in `src/server/use-cases.ts` (secret resolver for cookies, richer join result, `hasHostPower`, no self-targeting). The reference integration test is kept and passes unchanged apart from import paths.

## Tests

```bash
npm run typecheck && npm run lint
npm run test:unit                        # pure logic, architecture rules, WCAG contrast of the design tokens
npm run test:integration                 # real Postgres + Redis + livekit-server (infra/livekit.test.yaml)
scripts/test-stack.sh npm run test:api   # builds and starts web + worker, then HTTP-level tests
scripts/test-stack.sh npm run test:e2e   # real Chromium with a fake camera and microphone (npx playwright install chromium)
npm run test:resilience                  # stops Redis and Postgres under a running app (needs local binaries, see the file)
```

`scripts/test-stack.sh` expects Postgres, Redis and LiveKit (`infra/livekit.dev.yaml`) to be running. The relay test needs `infra/livekit.relay.yaml` with the node IP set to a non-loopback address (TURN will not relay to loopback).

## Security notes

- **Client IP.** Next.js passes a client-sent `X-Forwarded-For` through *unchanged*. Trusting it would let an attacker rotate fake addresses and bypass the password-attempt limit. The app therefore takes the IP only from `TRUSTED_IP_HEADER` (and from the Nth entry from the right for list headers), keys IPv6 by /64, and falls back to one shared, stricter bucket. Production refuses to start without the setting. This is covered by a test that sends forged headers.
- **CSRF**: `SameSite=Lax` cookies plus an exact `Origin` match on every state-changing request. **CSP** with a per-request nonce, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer` (meeting codes are in URLs), `Permissions-Policy`, HSTS over HTTPS.
- **Secrets.** Host and rejoin secrets are 256-bit random values in `HttpOnly` cookies, stored only as hashes; meeting passwords use scrypt; webhooks are verified against LiveKit's signature before parsing; unknown, ended and expired codes return identical responses; names are sanitized (control and bidi-override characters stripped) and always rendered as text.
- **Fail closed.** If Redis or Postgres is down, requests are refused with 503 rather than served without limits.
- **E2EE.** What it protects and what it does not is written on the in-app Security page. In short: it protects against a curious or breached media server; it does not hide metadata, and a malicious website could serve altered code.
- `npm audit`: 0 known vulnerabilities at the time of packaging.

## Operations

`GET /api/health` (readiness: Postgres and Redis must be up; LiveKit down is `degraded`). `GET /api/metrics` with `METRICS_TOKEN`: join results, webhook failures, outbox backlog and age, client-reported RTT, loss, jitter, join-to-first-audio, candidate types (relay share), reconnects. Logs are one JSON line each and carry no IP addresses, names, codes or tokens. See `docs/RUNBOOK.md` for incidents, key rotation and rollback. Migrations: `npm run migrate` (idempotent, advisory-locked); `db/migrations/0001_init.down.sql` is the rollback.

Support flag: adding `?relay=1` to a meeting link forces relay-only ICE for that browser, to check that a network can carry relayed calls.

## Verification

Run in a Linux sandbox against real PostgreSQL 16, Redis 7, `livekit-server` 1.13.11 and Chromium 158 (fake camera and microphone). Everything below passed on the final code.

| Suite | Result | What it proves |
|---|---|---|
| Type check, ESLint | clean | |
| Unit | 36 | quality maths, smoothing, stats parsing, IP attribution, config rules, entitlements, invite parsing, tile selection, report contents, WCAG AA contrast of both themes, **architecture boundaries** (each rule was shown to fail when violated) |
| Integration | 17 | the 8 reference tests plus: creation and plan limits, plan clock, time-limit enforcement and room deletion, retention, lookup uniformity, lock, roster, co-host takeover, **real server-side mute observed by a second participant**, signed role metadata, forged role rejected |
| HTTP API | 17 | CSRF, validation, cookies, authorization matrix, **forged `X-Forwarded-For` cannot beat the password limit**, forged and tampered webhooks, token replay after removal and after end, security headers, metrics, no-PII telemetry |
| Resilience | 2 | Redis down → 503 and no unthrottled joins; Postgres down → fast 503, nothing leaked; both recover without a restart |
| End-to-end (Chromium) | 31 | full meeting lifecycle with **decoded video frames and audible audio measured in both directions**; waiting room; chat (XSS payload inert); host mute; promotion; lock; removal; leave and rejoin; end for all; passwords and brute-force limit; one-to-one capacity; **worker ends a meeting at its plan limit**; **E2EE with right key, wrong key (nothing decodes, nothing readable), no key, and key never present in any request**; screen share; **network drop → "Reconnecting" → recovery**; live microphone switch; phone layout with 44 px targets; **forced relay (TURN/UDP) call**; axe WCAG 2.2 A/AA on every screen, both themes, including the live meeting with panels open (plus a control proving axe runs under the CSP); RTL layout; Arabic and Hindi names and chat; Android-WebView-like user agent shows the "Change server" card only inside the app |

| Android app | 64 policy checks, APK audit | URL and navigation security rules unit-tested in plain Java; the built APK parses, aligns, signs (v2 and v3) and passes a bytecode audit (no JavaScript bridge, certificate errors never bypassed, exact permissions); the audit was shown to fail on planted vulnerabilities; locked-server build registers only that host's `/j/` links and refuses `http://` |

### Not verified: read this before launch

- **The Android app has never been installed or run.** No phone or emulator was available. Permission dialogs, camera and microphone inside a real WebView, audio routing, rotation mid-call, the back-button prompt and deep links are untested. It also needs a hosted HTTPS server. See `android/README.md`.
- **Two separate devices on separate networks**, and any behaviour between Saudi Arabia and India (reachability, blocking, latency, legal position). Nothing here was run outside one machine.
- **TURN over TLS on port 443.** The relay path was verified over TURN/UDP on one host only. A forced-relay call over TLS needs real certificates and a real firewall.
- **Browsers other than Chromium** (Firefox, Safari, iOS, Android), real cameras and microphones, device unplugging, autoplay-blocked recovery, `setSinkId` speaker switching, picture-in-picture and full screen (the controls exist; they were not exercised).
- **More than 3 participants.** The 16-tile cap and camera unsubscribing are unit-tested only. No load test at all (the skill asks for twice expected peak).
- **Docker images, `docker-compose.yml` and the GitHub Actions workflow** were written but not run (no Docker daemon or runner was available). The standalone Next build that the web image runs *was* run and probed.
- **Alerts and dashboards, backup and restore, rollback rehearsal, spend caps.** The metrics exist; nothing consumes them yet.
- `infra/livekit.prod.example.yaml` is an unverified example.
- Privacy notice and terms are drafts for the operator; have counsel review them.

### Known rough edges

- One run of the HTTP API suite failed once (the webhook-driven eviction test) on the first start of a freshly extracted copy, and did not recur in 11 further runs. The likely cause is timing on a cold single-core machine, so the test's waits were widened to 20 s. If you see it fail repeatedly on your hardware, treat it as real.
- A guest who presses Cancel in the waiting room stays in the host's waiting list until denied or the meeting ends.
- Chat rate limiting is client-side (chat travels over the media connection, not the API); a hostile client can ignore it, though receivers drop floods.
- Quality caps (720p free, Data saver 360p) are enforced in the client. They are product limits, not a security boundary.
- If a host clears browser data they lose host control of that meeting (there is no host link for a second device yet).

### Dependency choices that differ from the reference app

`@livekit/protocol` is pinned to 1.54.1 (what `livekit-server-sdk` 2.20.1 depends on, so only one copy is installed); `ioredis` 6.1.0 and several others were chosen as the newest versions at least 14 days old; TypeScript is 6.0.3 because `typescript-eslint` does not yet support 7.0 (the code also type-checked cleanly on 7.0.2 during development). ESLint is 9.39.5: npm reports 9.x as past upstream support, but ESLint 10 only installed here by overriding the peer ranges of Next's lint plugins, which is a worse trade for a dev tool. Revisit when `eslint-config-next` declares ESLint 10 support.
#   M e e t - L i n e  
 #   M e e t - L i n e  
 