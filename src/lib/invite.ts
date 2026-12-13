// Pure helpers shared by pages and tests. No server imports: this file ships to the browser.

// Same alphabet and shape as the server's CODE_PATTERN (no i, l, o). A unit test keeps the two in step.
export const CODE_RE = /^[a-hjkmnp-z]{3}-[a-hjkmnp-z]{4}-[a-hjkmnp-z]{3}$/;

export interface Invite { code: string; key?: string }

/** Accepts a full link, a bare code, or a code typed without dashes. Returns null when nothing usable is found. */
export function parseInvite(input: string): Invite | null {
  const text = input.trim();
  if (!text) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^[\w.-]+\.[a-z]{2,}(:\d+)?\//i.test(text)) {
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
      const m = /^\/j\/([^/]+)\/?$/.exec(url.pathname);
      const code = m?.[1]?.toLowerCase();
      if (!code || !CODE_RE.test(code)) return null;
      const key = new URLSearchParams(url.hash.replace(/^#/, "")).get("k");
      return key ? { code, key } : { code };
    } catch { return null; }
  }
  const compact = text.toLowerCase().replace(/[\s_-]+/g, "");
  if (/^[a-hjkmnp-z]{10}$/.test(compact)) {
    const code = `${compact.slice(0, 3)}-${compact.slice(3, 7)}-${compact.slice(7)}`;
    return { code };
  }
  return null;
}

export const invitePath = (code: string, key?: string) => `/j/${code}${key ? `#k=${key}` : ""}`;
export const inviteUrl = (origin: string, code: string, key?: string) => origin + invitePath(code, key);

/** 256-bit random key, URL-safe. It lives in the link fragment, which browsers never send to servers. */
export function newE2eeKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = ""; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// The key is kept for the life of the tab only. It is never written to localStorage or sent to our servers.
const KEY = (code: string) => `vc.k.${code}`;
export const keyStore = {
  get(code: string): string | null { try { return sessionStorage.getItem(KEY(code)); } catch { return null; } },
  set(code: string, key: string) { try { sessionStorage.setItem(KEY(code), key); } catch { /* private mode: key stays in the URL */ } },
};
/** Reads #k= from the address bar (and remembers it for this tab), or falls back to what this tab already holds. */
export function keyForCode(code: string): string | null {
  const fromUrl = new URLSearchParams(location.hash.replace(/^#/, "")).get("k");
  if (fromUrl) { keyStore.set(code, fromUrl); return fromUrl; }
  return keyStore.get(code);
}
