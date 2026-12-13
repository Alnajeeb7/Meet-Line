# Runbook

Short, practical steps. Dashboards and alerts are not part of this repository yet (metrics are at `/api/metrics`); the signals below say what to watch.

## Quick triage

| Symptom | Look at | Likely action |
|---|---|---|
| Nobody can join, `/api/health` is 503 | `checks` in the body | Restore Postgres or Redis. The app recovers by itself; no restart needed. |
| Joins work, calls never connect | `checks.livekit`, client `client_failures_total{reason="connect_failed"}` | LiveKit down or ports closed (7881/tcp, UDP range). Check firewall and `use_external_ip`. |
| "Removed" person or ended meeting comes back | `outbox_pending`, `outbox_oldest_pending_seconds` | Worker not running or LiveKit unreachable. Start the worker; confirm LiveKit has `auto_create: false`. |
| Meetings overrun their plan limit | worker logs `housekeeping`, `became leader` | Worker not running or no leader. Only one worker holds the advisory lock; restart it. |
| Webhooks failing | `webhook_failures_total{reason}` | `signature`: key or secret mismatch between LiveKit and the app. `handler`: database trouble. A lost event is repaired by the worker's reconcile pass (every minute); redelivery is never relied on. |
| Many users report blocked calls in one region | `ice_candidate_type_total{type="relay"}` share, `reconnects_total` | See "TURN or region failure". If a network blocks calls, say so; do not add traffic disguise. |

## TURN or region failure

1. Run the diagnostics page from an affected network (`/help#diagnostics`) and compare with another network.
2. Confirm the relay is up and reachable on UDP 3478 and TLS (443 or 5349) with a valid certificate.
3. Test a forced-relay call: add `?relay=1` to a meeting link on both sides. It must connect and the connection details must say "Relayed".
4. Roll traffic to another region or node if you run more than one; drain a node before upgrading it.

## Abuse

Hosts can remove people and lock meetings. For a meeting you must close centrally, mark it ended (this closes access first; the worker deletes the room):
`UPDATE meetings SET status = 'ended', ended_at = now() WHERE code = '<code>';` then `INSERT INTO outbox (action, room) SELECT 'delete_room', id::text FROM meetings WHERE code = '<code>';`
For a flood from one network, lower the limits in `use-cases.ts` (`rl:create`, `rl:join`, `rl:pw`) or block at the CDN. Reports arrive at `CONTACT_EMAIL`.

## Key or secret leak

- **LiveKit API key**: add a new key pair to LiveKit's `keys:`, deploy the app with the new `LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`, then remove the old pair. Tokens last 10 minutes, so the old ones expire on their own.
- **`METRICS_TOKEN`, `DIAG_TURN_SECRET`**: change the variable and redeploy (and the coturn secret for TURN).
- **A meeting's host cookie leaked** (someone else controls it): end that meeting (above) and create a new one.
- Meeting invite links containing an E2EE key that were shared too widely: end the meeting; keys cannot be revoked.

## Rollback

Deploy the previous image. Migrations are additive, so the previous code runs against the new schema. Only for a full rollback of the first release, `db/migrations/0001_init.down.sql` drops every table and **destroys all data**: rehearse on a copy first. The rollback has not been rehearsed.

## Upgrades

Patch dependencies monthly and rerun `npm audit`, the full suite, and the browser matrix after major browser releases. Upgrade LiveKit by draining a node first so live calls survive.
