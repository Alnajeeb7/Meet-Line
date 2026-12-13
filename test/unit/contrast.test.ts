// WCAG 2.2 AA: every text/background pair that the UI actually uses, in both themes, parsed from the real CSS tokens.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");
const block = (sel: RegExp) => { const m = sel.exec(css); assert.ok(m, `block ${sel}`); return m[1]!; };
const tokens = (b: string) => Object.fromEntries([...b.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1]!, m[2]!]));
const dark = tokens(block(/:root\s*\{([^}]*)\}/)), light = { ...dark, ...tokens(block(/:root\[data-theme="light"\]\s*\{([^}]*)\}/)) };

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

const PAIRS: Array<[string, string, number, string]> = [
  ["text", "bg", 4.5, "body text"], ["text", "surface", 4.5, "text on cards"], ["text", "raised", 4.5, "text on buttons and inputs"],
  ["muted", "bg", 4.5, "secondary text"], ["muted", "surface", 4.5, "secondary text on cards"], ["muted", "raised", 4.5, "secondary text on raised"],
  ["accent", "bg", 4.5, "links and badges"], ["accent", "surface", 4.5, "accent on cards"], ["accent", "raised", 4.5, "accent on raised"],
  ["on-accent", "accent", 4.5, "primary button label"], ["on-danger", "danger", 4.5, "danger button label"],
  ["danger", "bg", 4.5, "error text"], ["danger", "surface", 4.5, "error text on cards"], ["danger", "raised", 4.5, "outline-danger button on hover"],
];
for (const [name, theme] of [["dark", dark], ["light", light]] as const)
  test(`contrast (${name}): all text pairs meet WCAG 2.2 AA`, () => {
    const failures = PAIRS.map(([fg, bg, min, what]) => ({ fg, bg, what, min, got: ratio(theme[fg]!, theme[bg]!) })).filter((p) => p.got < p.min);
    assert.deepEqual(failures.map((f) => `${f.what}: ${f.fg} on ${f.bg} = ${f.got.toFixed(2)} (needs ${f.min})`), []);
  });
