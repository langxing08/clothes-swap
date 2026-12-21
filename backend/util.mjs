// Shared helpers for the site's Worker API: honest JSON responses, cookies,
// HMAC signing for result URLs, upload probing, counters and a best-effort
// per-isolate rate limiter. Same-origin only: no CORS headers on purpose.

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

export function errorJson(status, data, extra = {}) {
  return json(data, status, extra);
}

/** A browser navigating to an API URL gets a page or a redirect, never raw JSON or an error dump. */
export function wantsHtml(request) {
  const accept = request.headers.get("accept") || "";
  return accept.includes("text/html");
}

export function redirectToHome(request) {
  return new Response(null, { status: 303, headers: { location: "/", "cache-control": "no-store" } });
}

/** Same as Response.redirect(), but with mutable headers: the dispatch layer
 *  rewrites security headers on every answer, and Response.redirect's headers
 *  are immutable there — that TypeError turned the 303 into a 500 (the
 *  provider checkout was already created, so the buyer saw an error with an
 *  order on the books). Only ever called with an https URL built in code. */
export function redirectResponse(location, status = 303) {
  return new Response(null, { status, headers: { location, "cache-control": "no-store" } });
}

export function getCookie(request, name) {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at === -1) continue;
    if (part.slice(0, at).trim() === name) return decodeURIComponent(part.slice(at + 1).trim());
  }
  return null;
}

/** attrs: { maxAge, httpOnly, path, sameSite, secure } — one cookie as a Set-Cookie string. */
export function setCookieHeader(name, value, attrs = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${attrs.path ?? "/"}`];
  if (attrs.maxAge !== undefined) parts.push(`Max-Age=${attrs.maxAge}`);
  if (attrs.httpOnly !== false) parts.push("HttpOnly");
  parts.push(`SameSite=${attrs.sameSite ?? "Lax"}`);
  if (attrs.secure !== false) parts.push("Secure");
  return parts.join("; ");
}

export function randomHex(bytes = 16) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomId(prefix = "g") {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
}

export async function hmacHex(key, message) {
  if (!key) return "";
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", material, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** HMAC-SHA256 over mixed parts (Uint8Array buffers or strings), hex — the image fingerprint's helper. */
export async function hmacBytesHex(key, parts) {
  if (!key) return "";
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const chunks = [];
  let total = 0;
  for (const part of parts) {
    const bytes = part instanceof Uint8Array ? part : enc.encode(String(part));
    chunks.push(bytes);
    total += bytes.length;
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const bytes of chunks) {
    joined.set(bytes, offset);
    offset += bytes.length;
  }
  const mac = await crypto.subtle.sign("HMAC", material, joined);
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEq(a, b) {
  const left = String(a);
  const right = String(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

export function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

export function textValue(value, max) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > max) return undefined; // too long: caller answers 400
  return text;
}

/** A form number inside [lo, hi]; anything else returns null (caller may clamp or ignore). */
export function numberValue(value, lo, hi) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return clamp(n, lo, hi);
}

export function nowIso() {
  return new Date().toISOString();
}

export function dayKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function monthKey(d = new Date()) {
  return d.toISOString().slice(0, 7);
}

export function nextDayKey() {
  return dayKey(new Date(Date.now() + 86400000));
}

export function nextMonthKey() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
}

/** Width and height of a PNG, JPEG or WebP image, read from its own bytes; null when unknown. */
export function imageDims(bytes) {
  try {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
      return { w: be32(b, 16), h: be32(b, 20) };
    }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
        }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        const len = (b[i + 2] << 8) | b[i + 3];
        if (len < 2) return null;
        i += 2 + len;
      }
      return null;
    }
    if (b.length > 30 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
      const format = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (format === "VP8X") return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      if (format === "VP8 ") return { w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff };
      if (format === "VP8L") {
        const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
        return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
    return null;
  } catch {
    return null;
  }
}

const be32 = (b, o) => (((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);

// Best-effort rate limiting: per isolate, per IP, sliding window. The allowance
// counters in D1 are the real gate for generations; this only blunts abuse.
const rateBuckets = new Map();

export function rateLimit(request, scope, limit, windowMs = 60000, keyOverride) {
  const ip = keyOverride || request.headers.get("cf-connecting-ip") || "unknown";
  const now = Date.now();
  const key = `${scope}:${ip}`;
  const hits = rateBuckets.get(key) || [];
  while (hits.length && now - hits[0] > windowMs) hits.shift();
  hits.push(now);
  rateBuckets.set(key, hits);
  if (rateBuckets.size > 5000) for (const [k, v] of rateBuckets) if (now - v[v.length - 1] > windowMs) rateBuckets.delete(k);
  return hits.length <= limit;
}

export async function getCount(db, subject, kind, period) {
  try {
    const row = await db.prepare("SELECT count FROM usage_counters WHERE subject = ?1 AND kind = ?2 AND period_start = ?3").bind(subject, kind, period).first();
    return row ? Number(row.count) : 0;
  } catch {
    return 0;
  }
}

export async function bumpCount(db, subject, kind, period) {
  await db
    .prepare(
      "INSERT INTO usage_counters (subject, kind, period_start, count) VALUES (?1, ?2, ?3, 1) ON CONFLICT (subject, kind, period_start) DO UPDATE SET count = count + 1"
    )
    .bind(subject, kind, period)
    .run();
}

/** Hash an IP for rate rows and abuse counts: keyed, never stored raw. */
export function hashIp(request, key) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  return hmacHex(key || "clothes-swap-ip", ip).then((h) => h.slice(0, 24));
}
