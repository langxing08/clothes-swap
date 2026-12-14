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
  starter_per_month: 100,
  pro_per_month: 250,
  pack_total: 60,
};

// The pricing contract's tiers (pricing.md, monetization/1.3): one source of
// truth for /api/pay/plan and for the over-limit card generate.mjs sends.
export const PLANS = {
  free: {
    label: "Free", price_usd: 0, period: "month", checkout_enabled: false,
    anonymous_per_day: 1, swaps_per_month: 30, reference_garments: 1, licence: "personal",
  },
  starter: {
    label: "Starter", price_usd: 9.99, period: "month", checkout_enabled: true,
    swaps_per_month: 100, reference_garments: 3, licence: "commercial", queue: "priority",
    intro_offer: { offer_id: "starter-intro", price_usd: 4.99, period: "first_month", new_customers_only: true },
  },
  "starter-annual": {
    label: "Starter yearly", price_usd: 109, period: "year", monthly_equivalent_usd: 9.08, checkout_enabled: true,
    swaps_per_month: 100, reference_garments: 3, licence: "commercial", queue: "priority",
  },
  pro: {
    label: "Pro", price_usd: 25.99, period: "month", checkout_enabled: true,
    swaps_per_month: 250, reference_garments: 6, licence: "commercial", queue: "first",
  },
  "pro-annual": {
    label: "Pro yearly", price_usd: 269, period: "year", monthly_equivalent_usd: 22.42, checkout_enabled: true,
    swaps_per_month: 250, reference_garments: 6, licence: "commercial", queue: "first",
  },
  "pack-60": {
    label: "60 Swap Pack", price_usd: 12.99, period: "one_time", checkout_enabled: true,
    swaps: 60, reference_garments: 3, licence: "commercial",
  },
};

/** Reference garments a tier may send with one swap (the sold entitlement). */
export function refLimitFor(tier) {
  if (tier === "pro" || tier === "pro-annual") return 6;
  if (tier === "starter" || tier === "starter-annual" || tier === "pack-60") return 3;
  return 1;
}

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
  const paidTier = await entitlementTier(env, subject);
  const used = {};
  if (anon) {
    used.daily = subject ? await getCount(env.DB, subject, "daily", dayKey()) : 0;
  } else {
    used.month = await getCount(env.DB, subject, "monthly", monthKey());
    const pack = await getCount(env.DB, subject, "pack", "pack");
    if (pack > 0) used.pack = pack;
  }
  return json({
    paid: Boolean(paidTier),
    plan: paidTier || null,
    tier,
    limits: { ...LIMITS, free_per_month: LIMITS.free_per_month, anonymous_per_day: LIMITS.anonymous_per_day },
    used,
    plans: PLANS,
  });
}

/** The buyer's active entitlement (a pack or subscription the webhook granted). */
async function entitlementTier(env, subject) {
  if (!subject || subject.startsWith("anon:")) return null;
  try {
    const row = await env.DB
      .prepare("SELECT tier FROM entitlements WHERE google_sub = ?1 AND (period_end IS NULL OR period_end > ?2) ORDER BY period_end DESC LIMIT 1")
      .bind(subject, new Date().toISOString())
      .first();
    return row?.tier || null;
  } catch {
    return null; // the entitlements table arrives with the selling migration
  }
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
