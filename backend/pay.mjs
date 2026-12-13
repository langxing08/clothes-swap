// /api/pay/* — the pricing contract's routes.
// The owner has paused public sales (publicSalesAllowed: false), so nothing here
// creates a checkout and no buy button exists anywhere on the site. The routes
// still answer exactly as the contract declares for their current state:
// signed-out checkout redirects to sign-in; missing Waffo keys answer
// 503 waffo_not_connected; a paused store refuses with 403 sales_paused. The
// webhook always verifies a signature over the raw body and rejects the rest.

import { json, errorJson, redirectToHome, wantsHtml, getCookie, hmacHex, timingSafeEq, rateLimit, getCount, monthKey, dayKey } from "./util.mjs";
import { SESSION_COOKIE } from "./auth.mjs";

export const LIMITS = {
  anonymous_per_day: 1,
  free_per_month: 30,
  pro_per_month: 80,
  studio_per_month: 200,
  pack_total: 40,
};

export function salesAllowed(env) {
  return String(env.PUBLIC_SALES_ALLOWED ?? "true").toLowerCase() === "true";
}

function waffoKeys(env) {
  return Boolean(env.PAYMENT_MERCHANT_ID && env.PAYMENT_PRIVATE_KEY);
}

async function isSignedIn(request, env) {
  return Boolean(getCookie(request, SESSION_COOKIE));
}

export async function handlePay(request, env, url, path) {
  const sub = path.slice("/pay/".length);
  const method = request.method;

  if (sub === "plan" && method === "GET") return planInfo(request, env);

  if (sub === "status" && method === "GET") {
    return json({
      project: env.SHIPSITE_PROJECT_ID ?? null,
      products: [],
      keysBound: waffoKeys(env),
      mode: waffoKeys(env) ? (String(env.PAYMENT_MERCHANT_ID || "").startsWith("test") ? "test" : "live") : "test",
      publicSalesAllowed: salesAllowed(env),
    });
  }

  if (sub === "checkout" && method === "GET") {
    if (!(await isSignedIn(request, env))) {
      const target = wantsHtml(request) ? "/api/auth/google/start?returnTo=%2Fpricing%2F" : "/api/auth/google/start?returnTo=%2Fpricing%2F";
      return new Response(null, { status: 303, headers: { location: target, "cache-control": "no-store" } });
    }
    if (!waffoKeys(env)) return errorJson(503, { error: "waffo_not_connected", detail: "The owner's payment keys are not set up." });
    if (!salesAllowed(env)) return errorJson(403, { error: "sales_paused", detail: "Buying is paused right now; nothing is charged." });
    return errorJson(503, { error: "waffo_not_configured", detail: "No products exist in the store yet." });
  }

  if (sub === "return" && method === "GET") {
    return new Response(null, { status: 303, headers: { location: "/pricing/", "cache-control": "no-store" } });
  }

  if (sub === "portal" && method === "GET") {
    if (!(await isSignedIn(request, env))) {
      return new Response(null, { status: 303, headers: { location: "/api/auth/google/start?returnTo=%2Fpricing%2F", "cache-control": "no-store" } });
    }
    if (!waffoKeys(env)) return errorJson(503, { error: "waffo_not_connected", detail: "The owner's payment keys are not set up." });
    return errorJson(403, { error: "sales_paused", detail: "Buying is paused right now." });
  }

  if (sub === "webhook" && method === "POST") return webhook(request, env);

  return wantsHtml(request) ? redirectToHome(request) : errorJson(404, { error: "not_found" });
}

async function planInfo(request, env) {
  const { subjectFor } = await import("./auth.mjs");
  const { subject, tier, anon } = await subjectFor(request, env);
  const remaining = {};
  if (anon) {
    if (subject) remaining.daily = Math.max(0, LIMITS.anonymous_per_day - (await getCount(env.DB, subject, "daily", dayKey())));
    else remaining.daily = LIMITS.anonymous_per_day;
  } else {
    remaining.monthly = Math.max(0, LIMITS.free_per_month - (await getCount(env.DB, subject, "monthly", monthKey())));
    const pack = Math.max(0, LIMITS.pack_total - (await getCount(env.DB, subject, "pack", "pack")));
    if (pack > 0) remaining.pack = pack;
  }
  return json({ tier, remaining, limits: LIMITS });
}

async function webhook(request, env) {
  if (!rateLimit(request, "webhook", 120)) return errorJson(429, { error: "rate_limited" });
  const raw = await request.text();
  const signature = request.headers.get("x-waffo-signature") || request.headers.get("waffo-signature") || "";
  const key = env.PAYMENT_PRIVATE_KEY;
  if (!key || !signature) return errorJson(400, { error: "invalid_signature" });
  const expected = await hmacHex(key, raw);
  if (!timingSafeEq(signature, expected)) return errorJson(400, { error: "invalid_signature" });
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return errorJson(400, { error: "invalid_signature" });
  }
  // With sales paused no valid purchase event can arrive; record what arrived.
  if (event && event.event && event.order_id) {
    await env.DB
      .prepare(
        "INSERT INTO orders (id, google_sub, plan, amount, status, waffo_ref, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT (id) DO UPDATE SET status = excluded.status"
      )
      .bind(String(event.order_id).slice(0, 64), String(event.customer ?? "unknown").slice(0, 128), String(event.plan ?? "unknown").slice(0, 40), Number(event.amount_usd ?? 0), String(event.event).slice(0, 32), String(event.order_id).slice(0, 64), new Date().toISOString())
      .run();
  }
  return json({ received: true });
}
