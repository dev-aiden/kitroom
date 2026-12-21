// Which addresses the preview pane next to the terminal may show (#15): only
// this computer's own servers (what a CLI session starts with `npm run dev` and
// the like). Anything else opens in the system browser instead, so the pane is
// never a general web browser holding the user's sign-ins.

/** IPv4 loopback (127.0.0.0/8) or the IPv6 loopback. */
function loopback(host: string): boolean {
  if (host === "[::1]" || host === "::1") return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return Boolean(m && Number(m[1]) === 127 && m.slice(2).every((n) => Number(n) <= 255));
}

/** A local http(s) address: localhost, *.localhost or a loopback IP. */
export function isLocalUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length > 2048) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || loopback(host);
}

/**
 * What the user typed in the address bar → a local URL, or null.
 * `3000` → http://localhost:3000/, `localhost:5173/x` → http://localhost:5173/x,
 * and the "any address" form dev servers print (0.0.0.0) → localhost.
 */
export function previewUrl(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (/^\d{2,5}$/.test(s)) s = `localhost:${s}`;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.hostname === "0.0.0.0" || u.hostname === "[::]") u.hostname = "localhost";
  const out = u.toString();
  return isLocalUrl(out) ? out : null;
}
