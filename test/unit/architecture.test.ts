// Architecture rules from architecture.md, enforced by scanning real imports instead of trusting reviewers.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
});
const files = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "scripts"))];
// Real import statements only (static, side-effect and dynamic), never the word "from" inside a comment.
const IMPORT = /^\s*(?:import|export)\b[^;"']*?\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm;
const importsOf = (file: string) => [...readFileSync(file, "utf8").matchAll(IMPORT)].map((m) => (m[1] ?? m[2] ?? m[3])!);
const rel = (f: string) => relative(ROOT, f);
const offenders = (pred: (file: string, spec: string) => boolean) => files.flatMap((f) => importsOf(f).filter((s) => pred(rel(f), s)).map((s) => `${rel(f)} imports ${s}`));

test("invariant 8: only features/rtc (client) and server/adapters import LiveKit", () => {
  assert.deepEqual(offenders((f, s) => /^(livekit-client|livekit-server-sdk|@livekit\/)/.test(s) && !f.startsWith("src/features/rtc/") && !f.startsWith("src/server/adapters/")), []);
});
test("invariant 8 (client side): livekit-server-sdk never reaches the browser, livekit-client never reaches the server", () => {
  assert.deepEqual(offenders((f, s) => s.startsWith("livekit-server-sdk") && f.startsWith("src/features/")), []);
  assert.deepEqual(offenders((f, s) => s.startsWith("livekit-client") && f.startsWith("src/server/")), []);
});
test("database and cache drivers live only in adapters, the container, the worker and scripts", () => {
  assert.deepEqual(offenders((f, s) => /^(pg|ioredis)$/.test(s) && !f.startsWith("src/server/adapters/") && !["src/server/container.ts", "src/worker/index.ts", "scripts/migrate.ts"].includes(f)), []);
});
test("use cases and domain depend only on each other, ports, pure helpers and node:crypto: never on adapters, HTTP, or config", () => {
  const allowed = /^(\.\/(domain|ports|entitlements|meeting-code)|node:crypto)$/;
  assert.deepEqual(offenders((f, s) => (f === "src/server/use-cases.ts" || f === "src/server/domain.ts" || f === "src/server/ports.ts") && !allowed.test(s)), []);
});
test("client code never imports server-only modules (database, config, container, http helpers)", () => {
  const serverOnly = /(^|\/)(server\/(container|config|http|logger|metrics|adapters\/.*)|worker\/.*)$/;
  assert.deepEqual(offenders((f, s) => (f.startsWith("src/features/") || f.startsWith("src/components/") || f.startsWith("src/lib/")) && /^(@\/server\/|\.\.?\/.*server\/)/.test(s) && serverOnly.test(s)), []);
});
test("secrets: nothing under src/features, components or lib reads server environment variables", () => {
  const bad = files.filter((f) => /^src\/(features|components|lib)\//.test(rel(f)) && /process\.env\.(?!NODE_ENV|NEXT_PUBLIC_)/.test(readFileSync(f, "utf8")));
  assert.deepEqual(bad.map(rel), []);
});
