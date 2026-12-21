// /api/auth/* — the site's own Google sign-in (five fixed paths), plus the
// session helpers every other route uses to tell a visitor's submissions apart.
//  - GET  /api/auth/config           → { sign_in_ready }
//  - GET  /api/auth/google/start     → 302 to Google's consent screen (state cookie)
//  - GET  /api/auth/google/callback  → session created, cookies set, 303 back
//  - GET  /api/auth/me               → the account for a session, 401 without one
//  - POST /api/auth/logout           → ends the session; 303 home for a browser
//                                      navigation, JSON for a fetch
// Without GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET on the Worker the config
// answers sign_in_ready:false and the header shows "Sign-in coming soon" while
// every anonymous path keeps working; the feature turns on by itself once the
// owner's keys are added.

import { json, errorJson, getCookie, setCookieHeader, randomHex, nowIso, wantsHtml, rateLimit, redirectResponse } from "./util.mjs";

export const SESSION_COOKIE = "shipsite_session";
export const HINT_COOKIE = "shipsite_session_hint";
export const ANON_COOKIE_NAME = "cs_anon";
export const OAUTH_STATE_COOKIE = "cs_oauth";
const SESSION_TTL = 30 * 86400;
const ANON_TTL = 400 * 86400;

export function googleReady(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

export function newAnonId() {
  return randomHex(16);
}

export function validAnonId(id) {
  return typeof id === "string" && /^[0-9a-f]{32}$/.test(id);
}

export function anonSetCookie(id) {
  return setCookieHeader(ANON_COOKIE_NAME, id, { maxAge: ANON_TTL });
}

/** A session row for the request's cookie, or null (expired, absent, or DB hiccup → read as signed out). */
export async function sessionFor(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || !/^[0-9a-f]{48}$/.test(token)) return null;
  try {
    const row = await env.DB.prepare("SELECT token, google_sub, email, name, expires_at FROM sessions WHERE token = ?1").bind(token).all();
    const session = row.results?.[0];
    if (!session || String(session.expires_at) < nowIso()) return null;
    return session;
  } catch {
    return null;
  }
}

/**
 * The visitor as the allowance rows see them: `sub:<google_sub>` for a signed-in
 * visitor (tier "free"), `anon:<id>` for an anonymous cookie (tier
 * "free-anonymous"), or a null subject when no cookie exists yet.
 */
export async function subjectFor(request, env) {
  const session = await sessionFor(request, env);
  if (session) return { subject: `sub:${session.google_sub}`, tier: "free", anon: false, session };
  const id = getCookie(request, ANON_COOKIE_NAME);
  if (validAnonId(id)) return { subject: `anon:${id}`, tier: "free-anonymous", anon: true, session: null };
  return { subject: null, tier: "free-anonymous", anon: true, session: null };
}

export async function subjectInfo(request, env) {
  return subjectFor(request, env);
}

function sessionCookiePair(token) {
  return [
    setCookieHeader(SESSION_COOKIE, token, { maxAge: SESSION_TTL }),
    setCookieHeader(HINT_COOKIE, "1", { maxAge: SESSION_TTL, httpOnly: false }),
  ];
}

function clearedCookiePair() {
  return [
    setCookieHeader(SESSION_COOKIE, "", { maxAge: 0 }),
    setCookieHeader(HINT_COOKIE, "", { maxAge: 0, httpOnly: false }),
  ];
}

function withCookies(body, status, cookies) {
  const headers = new Headers({ "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  if (body !== null) {
    headers.set("content-type", "application/json; charset=utf-8");
    return new Response(JSON.stringify(body), { status, headers });
  }
  return new Response(null, { status, headers });
}

function decodeIdTokenPayload(idToken) {
  try {
    const part = String(idToken).split(".")[1];
    if (!part) return null;
    const normal = part.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normal + "=".repeat((4 - (normal.length % 4)) % 4);
    const text = atob(padded);
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Only a literal same-site path may be a return target (never a full URL, never protocol-relative). */
function safeReturnTo(value) {
  const raw = String(value ?? "");
  if (!raw.startsWith("/")) return "/";
  if (raw.startsWith("//")) return "/";
  if (raw.includes("\\")) return "/";
  return raw.slice(0, 300);
}

export async function handleAuth(request, env, url, path) {
  const method = request.method;

  if (path === "/auth/config" && method === "GET") {
    return json({ sign_in_ready: googleReady(env) });
  }

  if (path === "/auth/me" && method === "GET") {
    const session = await sessionFor(request, env);
    if (!session) return json({ error: "signed_out" }, 401);
    return json({ signedIn: true, user: { email: session.email, name: session.name ?? null, picture: null }, plan: "free", subscription: false });
  }

  if (path === "/auth/logout" && method === "POST") {
    const token = getCookie(request, SESSION_COOKIE);
    if (token) {
      try { await env.DB.prepare("DELETE FROM sessions WHERE token = ?1").bind(token).run(); } catch { /* read as ended */ }
    }
    const browserNavigation = wantsHtml(request) && request.headers.get("x-requested-with") !== "fetch";
    if (browserNavigation) return withCookies(null, 303, clearedCookiePair()).withRedirect ?? new Response(null, { status: 303, headers: clearedCookieHeaders() });
    return withCookies({ ok: true }, 200, clearedCookiePair());
  }

  if (path === "/auth/google/start" && method === "GET") {
    if (!googleReady(env)) {
      // No keys yet (backend contract be-2): a browser lands back on the home
      // page with the reason in its query; a script gets the 409 JSON error.
      if (wantsHtml(request)) {
        return redirectResponse(`${url.origin}/?sign_in=google_auth_not_configured`, 302);
      }
      return errorJson(409, { error: "google_auth_not_configured" });
    }
    if (!rateLimit(request, "auth", 20)) return errorJson(429, { error: "rate_limited", detail: "Too many sign-in attempts; try again in a minute." });
    const returnTo = safeReturnTo(url.searchParams.get("returnTo"));
    const state = randomHex(16);
    const stateCookie = setCookieHeader(OAUTH_STATE_COOKIE, `${state}|${encodeURIComponent(returnTo)}`, { maxAge: 600 });
    const redirect = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    redirect.searchParams.set("client_id", String(env.GOOGLE_CLIENT_ID));
    redirect.searchParams.set("redirect_uri", `${url.origin}/api/auth/google/callback`);
    redirect.searchParams.set("response_type", "code");
    redirect.searchParams.set("scope", "openid email profile");
    redirect.searchParams.set("state", state);
    redirect.searchParams.set("prompt", "select_account");
    return new Response(null, { status: 302, headers: { location: redirect.toString(), "set-cookie": stateCookie, "cache-control": "no-store" } });
  }

  if (path === "/auth/google/callback" && method === "GET") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const stored = getCookie(request, OAUTH_STATE_COOKIE) || "";
    const [expectedState, storedReturn] = stored.split("|");
    const returnTo = safeReturnTo(storedReturn ? decodeURIComponent(storedReturn) : "/");
    const clear = setCookieHeader(OAUTH_STATE_COOKIE, "", { maxAge: 0 });
    if (!code || !state || !expectedState || state !== expectedState) {
      return new Response(null, { status: 303, headers: { location: `${url.origin}${returnTo}`, "set-cookie": clear, "cache-control": "no-store" } });
    }
    let email = "";
    let sub = "";
    let name = null;
    try {
      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: String(env.GOOGLE_CLIENT_ID),
          client_secret: String(env.GOOGLE_CLIENT_SECRET),
          redirect_uri: `${url.origin}/api/auth/google/callback`,
          grant_type: "authorization_code",
        }),
      });
      if (!tokenResponse.ok) throw new Error(`token_${tokenResponse.status}`);
      const tokens = await tokenResponse.json();
      const payload = decodeIdTokenPayload(tokens?.id_token);
      if (!payload?.sub || !payload?.email) throw new Error("id_token");
      sub = String(payload.sub);
      email = String(payload.email);
      name = payload.name ? String(payload.name).slice(0, 120) : null;
    } catch {
      return new Response(null, { status: 303, headers: { location: `${url.origin}${returnTo}`, "set-cookie": clear, "cache-control": "no-store" } });
    }
    const token = randomHex(24);
    const expires = new Date(Date.now() + SESSION_TTL * 1000).toISOString();
    await env.DB
      .prepare("INSERT INTO sessions (token, google_sub, email, name, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
      .bind(token, sub, email, name, nowIso(), expires)
      .run();
    const cookies = [clear, ...sessionCookiePair(token)];
    return new Response(null, { status: 303, headers: Object.fromEntries([["location", `${url.origin}${returnTo}`], ["cache-control", "no-store"], ...cookies.map((c) => ["set-cookie", c])]) });
  }

  return errorJson(404, { error: "not_found" });
}

function clearedCookieHeaders() {
  const headers = new Headers({ location: "/", "cache-control": "no-store" });
  for (const cookie of clearedCookiePair()) headers.append("set-cookie", cookie);
  return headers;
}
