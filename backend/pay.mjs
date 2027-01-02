// Payments on Waffo (the owner's store) — checkout, the buyer's return, the
// customer portal and the webhook that grants what was paid for. The selling
// funnel's money events (checkout_started, checkout_completed, purchase,
// refund, paid_task) are written here, straight into shipsite_events, never by
// a page: the browser route refuses anything starting checkout_ or purchase_.
// Sales follow PUBLIC_SALES_ALLOWED: when it is false nobody can buy and the
// checkout route answers 403 sales_paused.
//
// Pricing source of truth: PLAN_PRICING in backend/pricing.mjs. Free swaps run
// on the visitor's device (no cloud lane, no cost), so every unit sold here is
// a cloud swap: the 3-swap pack ($2.99 once, entry offer), Pro ($5/mo) and
// Pro yearly ($50/yr), 13 cloud swaps a month on the Pro plans. Products live
// in the owner's Waffo store; PAYMENT_PRODUCT_IDS maps tier -> product id.
// The Worker picks its keys by the environment it runs in ([env.preview] gets
// PAYMENT_TEST_*, production the live PAYMENT_*), so production always charges
// with the live pair. Webhooks are verified with @waffo/pancake-ts's
// verifyWebhook (Waffo signs with its own per-environment key, one key pair
// per environment and the same for every store, so no secret is stored here).

import {
  json, errorJson, redirectToHome, redirectResponse, rateLimit, hmacHex, timingSafeEq,
  getCount, monthKey, nextMonthKey, nowIso, randomId, wantsHtml,
} from "./util.mjs";
import { subjectFor } from "./auth.mjs";
import { resolveEntitlement, SWAPS_PER_PACK, SWAPS_PER_MONTH, getUsageUsed } from "./entitlement.mjs";
import { PLAN_PRICING } from "./pricing.mjs";
import { WaffoPancake, verifyWebhook } from "@waffo/pancake-ts";

// --- the owner's payment account ------------------------------------------

function waffoClient(env) {
  const production = String(env.SHIPSITE_ENVIRONMENT || "") === "production";
  const merchantId = production ? env.PAYMENT_MERCHANT_ID : (env.PAYMENT_TEST_MERCHANT_ID || env.PAYMENT_MERCHANT_ID);
  const privateKey = production ? env.PAYMENT_PRIVATE_KEY : (env.PAYMENT_TEST_PRIVATE_KEY || env.PAYMENT_PRIVATE_KEY);
  if (!merchantId || !privateKey) return { keysBound: false, mode: production ? "live" : "test" };
  return {
    keysBound: true,
    mode: production ? "live" : "test",
    client: new WaffoPancake({ merchantId, privateKey }),
  };
}

function productForTier(env, tier) {
  let ids = {};
  try { ids = JSON.parse(String(env.PAYMENT_PRODUCT_IDS || "{}")); } catch { ids = {}; }
  return typeof ids[tier] === "string" ? ids[tier] : null;
}

export function salesAllowed(env) {
  const raw = String(env.PUBLIC_SALES_ALLOWED ?? "true").trim().toLowerCase();
  return raw !== "false" && raw !== "0" && raw !== "off";
}

// --- server-side retrieval --------------------------------------------------
// The grant must not depend on a webhook arriving. On return and on the
// buyer's own plan refresh the Worker retrieves that exact original store
// order from Waffo (by the merchant external id the checkout was created
// with) and grants with the same atomic, idempotent SQL the signed webhook
// uses — only when the order settled for the saved amount, in the right
// mode, for this project, for this buyer.
async function retrieveSettledOrder(env, row) {
  const { client, mode } = waffoClient(env);
  const storeId = String(env.WAFFO_STORE_ID || "");
  if (!client || !storeId) return false;
  let orders = [];
  try {
    const res = await client.graphql.query({
      query: `query($s: String!, $ext: StringFilter) { onetimeOrders(storeId: $s, filter: { orderMerchantExternalId: $ext }, limit: 5) { id status testMode orderMerchantExternalId metadata total { amount } merchantProvidedBuyerIdentity } }`,
      variables: { s: storeId, ext: { eq: String(row.id).slice(0, 64) } },
    });
    orders = (res && res.data && res.data.onetimeOrders) || [];
  } catch {
    return false;
  }
  const order = orders.find((o) => String((o && o.orderMerchantExternalId) || "") === String(row.id));
  if (!order || String(order.status || "") !== "completed") return false;
  const test = mode === "test";
  if (typeof order.testMode === "boolean" && order.testMode !== test) return false;
  let meta = {};
  try {
    meta = typeof order.metadata === "string" ? JSON.parse(order.metadata) : (order.metadata || {});
  } catch {
    meta = {};
  }
  const projectId = String(meta.shipsite_project_id || "");
  if (projectId && env.SHIPSITE_PROJECT_ID && projectId !== String(env.SHIPSITE_PROJECT_ID)) return false;
  if (order.merchantProvidedBuyerIdentity && String(row.google_sub || "") && String(order.merchantProvidedBuyerIdentity) !== String(row.google_sub)) return false;
  const amount = Number(String((order.total && order.total.amount) ?? "").replace(/[^0-9.]/g, ""));
  const saved = Number(row.amount);
  if (Number.isFinite(amount) && amount > 0 && Number.isFinite(saved) && Math.abs(amount - saved) > 0.005) return false;
  try {
    await env.DB.prepare("UPDATE orders SET status = 'paid' WHERE id = ?1 AND status <> 'paid' AND status <> 'refunded'").bind(row.id).run();
    if (row.google_sub && ["pack", "pro", "pro-annual"].includes(String(row.plan))) {
      await env.DB
        .prepare("INSERT OR IGNORE INTO entitlements (subject, tier, order_id, created_at) VALUES (?1, ?2, ?3, ?4)")
        .bind(String(row.google_sub).slice(0, 128), String(row.plan), row.id, nowIso())
        .run();
    }
  } catch {
    return false;
  }
  const amountUsd = Number.isFinite(amount) && amount > 0 ? amount : saved;
  await writeEvent(env, "purchase", "/api/pay/return", {
    plan: row.plan,
    amount_usd: Number.isFinite(amountUsd) ? amountUsd : undefined,
    order_id: row.id,
    provider: "waffo",
    source: "retrieval",
    test,
  });
  await writeEvent(env, "checkout_completed", "/api/pay/return", { plan_id: row.plan, order_id: row.id, provider: "waffo", test });
  return true;
}

// --- funnel events (the Worker's own writes) -------------------------------

// The table's id contract: "evs_" + 16 lowercase hex for every row the Worker writes.
const newEventId = () =>
  "evs_" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

export async function writeEvent(env, name, path, props) {
  try {
    await env.DB
      .prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
      .bind(newEventId(), String(name).slice(0, 40), String(path || "/").slice(0, 300), props ? JSON.stringify(props).slice(0, 800) : null, nowIso(), "")
      .run();
  } catch {
    // Measurement must never break the buyer's flow.
  }
}

// --- the kept page ----------------------------------------------------------
// The rules the buyer's return follows, copied from the platform's checkout
// contract: the checkout link knows the page and scroll position it was
// pressed on (its query carries from, the page also sends a from value on its
// fetch calls) and return/cancel lead back there. Only same-origin http(s)
// paths are kept, never an API route, a non-page extension or an off-site
// address; of the query only src, via and the utm_* keys ride along, each
// value capped at 64 characters.

const SAFE_PATH = /^\/(?:[A-Za-z0-9._~!$&'()*+,;=:@-]+\/?)*(?:\?[A-Za-z0-9._~!$&'()*+,;=:@/%-]*)?$/;
const KEEP_PARAMS = ["src", "via", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

function keptPathOf(path, search) {
  path = path || "/";
  search = search || "";
  if (!SAFE_PATH.test(path + (search ? `?${search}` : ""))) return null;
  if (/^\/api\//.test(path)) return null;
  if (/\.(php|asp|aspx|jsp|cgi)$/i.test(path)) return null;
  const kept = new URLSearchParams();
  const params = new URLSearchParams(search);
  for (const key of KEEP_PARAMS) {
    const value = params.get(key);
    if (value && /^[ -~]{1,64}$/.test(value)) kept.set(key, value.slice(0, 64));
  }
  return path + (kept.size ? `?${kept.toString()}` : "");
}

// Same-origin page paths only, parsed without inventing a base URL: a
// relative path, or an absolute http(s) URL with its origin stripped. No
// other scheme and no off-site host ever becomes the kept page.
function keptPathFrom(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let rest = raw.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(rest)) {
    rest = rest.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]+/i, "");
  }
  if (!rest.startsWith("/")) return null;
  const q = rest.indexOf("?");
  const path = q === -1 ? rest : rest.slice(0, q);
  const search = q === -1 ? "" : rest.slice(q + 1);
  return keptPathOf(path, search);
}

function keptHref(request) {
  const url = new URL(request.url);
  return (
    keptPathFrom(url.searchParams.get("from")) ||
    keptPathFrom(request.headers.get("referer")) ||
    "/"
  );
}

function cleanTag(value, max) {
  const s = String(value ?? "").trim();
  return /^[A-Za-z0-9_.:-]{1,40}$/.test(s) && s.length <= (max || 40) ? s : null;
}

// --- routes -----------------------------------------------------------------

// POST /api/pay/checkout?plan=<tier> — sign in if needed, then straight to the
// provider's hosted checkout. The query may carry funnel tags (sfr, offer,
// variant, moment); they ride on the provider checkout's metadata and come
// back on the webhook's order, so a purchase can be attributed without any
// buyer identity leaving the site. The order row is written when the provider
// checkout exists; the webhook matches it by id.
export async function handleCheckout(request, env) {
  const origin = new URL(request.url).origin;
  if (!salesAllowed(env)) return errorJson(403, { error: "sales_paused", detail: "Checkout is paused right now." });
  const { client, keysBound } = waffoClient(env);
  if (!keysBound) {
    return errorJson(503, { error: "waffo_not_connected", detail: "The owner has not connected the payment account yet." });
  }
  if (!rateLimit(request, "checkout", 10)) {
    return errorJson(429, { error: "rate_limited", detail: "Too many checkout attempts; try again shortly." });
  }

  const url = new URL(request.url);
  const info = await subjectFor(request, env);
  if (!info.subject) {
    const back = keptHref(request);
    return redirectResponse(`${origin}/api/auth/google/start?returnTo=${encodeURIComponent(back)}`, 303);
  }

  const tier = url.searchParams.get("plan") || "";
  if (!Object.prototype.hasOwnProperty.call(PLAN_PRICING, tier) || tier === "free") {
    return errorJson(404, { error: "invalid_plan", detail: "That plan does not exist." });
  }
  const productId = productForTier(env, tier);
  if (!productId) {
    return errorJson(503, { error: "products_missing", detail: "Checkout is not set up for this plan yet." });
  }

  const sfr = cleanTag(url.searchParams.get("sfr"));
  const offer = cleanTag(url.searchParams.get("offer"));
  const variant = cleanTag(url.searchParams.get("variant"), 24);
  const moment = cleanTag(url.searchParams.get("moment"), 24);

  const orderId = randomId("ord");
  const price = PLAN_PRICING[tier];
  const amount = typeof price.once === "number" ? price.once : typeof price.monthly === "number" ? price.monthly : price.yearly;
  const metadata = {
    shipsite_project_id: String(env.SHIPSITE_PROJECT_ID || ""),
    shipsite_plan: tier,
    ...(sfr ? { shipsite_ref: sfr } : {}),
    ...(offer ? { shipsite_offer: offer } : {}),
    ...(variant ? { shipsite_variant: variant } : {}),
    ...(moment ? { shipsite_moment: moment } : {}),
  };

  let checkout;
  try {
    checkout = await client.checkout.authenticated.create({
      productId,
      currency: "USD",
      buyerIdentity: info.subject,
      orderMerchantExternalId: orderId,
      successUrl: `${origin}/api/pay/return`,
      metadata,
    });
  } catch (err) {
    const reason = /abort|timeout|network|fetch/i.test(String(err)) ? "timeout_or_network" : "other";
    await writeEvent(env, "checkout_error", "/api/pay/checkout", { reason, test: waffoClient(env).mode === "test" ? true : undefined });
    return errorJson(502, { error: "checkout_failed", detail: "Starting checkout failed; nothing was charged." });
  }
  const sessionId = String(checkout?.sessionId || "");
  const href = String(checkout?.checkoutUrl || "");
  if (!sessionId || !/^https:\/\//.test(href)) {
    await writeEvent(env, "checkout_error", "/api/pay/checkout", { reason: "other" });
    return errorJson(502, { error: "checkout_failed", detail: "Starting checkout failed; nothing was charged." });
  }

  try {
    await env.DB
      .prepare("INSERT INTO orders (id, google_sub, plan, amount, status, waffo_ref, created_at) VALUES (?1, ?2, ?3, ?4, 'created', ?5, ?6)")
      .bind(orderId, info.subject, tier, amount, sessionId, nowIso())
      .run();
  } catch {
    // The provider checkout exists; the webhook can still grant by its
    // merchant external id. A missing row must not strand the buyer.
  }
  await writeEvent(env, "checkout_started", "/api/pay/checkout", {
    plan_id: tier,
    offer_id: offer || undefined,
    variant: variant || undefined,
    moment: moment || undefined,
    ref: sfr || undefined,
    order_id: orderId,
    provider: "waffo",
  });
  return redirectResponse(href, 303);
}

// GET /api/pay/return?session_id=… — the provider sends the buyer back here
// after paying; lead them to the page they started from with ?checkout=success
// (keeping src/via/utm_* and forwarding the session id when it is a real one),
// where the page then polls /api/pay/plan.
export async function handleReturn(request, env) {
  const url = new URL(request.url);
  const session = url.searchParams.get("session_id") || "";
  if (/^cs_/.test(session)) {
    // Retrieval on return: settle the order now if Waffo already has it, so
    // the grant does not wait for a webhook (the redirect never breaks on it).
    try {
      const row = await env.DB
        .prepare("SELECT id, google_sub, plan, amount, status FROM orders WHERE waffo_ref = ?1")
        .bind(session.slice(0, 200))
        .first();
      if (row && row.status !== "paid" && row.status !== "refunded") await retrieveSettledOrder(env, row);
    } catch {
      // The redirect must happen either way.
    }
  }
  const base = keptHref(request);
  const params = new URLSearchParams();
  params.set("checkout", "success");
  if (/^cs_/.test(session)) params.set("session_id", session);
  const sep = base.includes("?") ? "&" : "?";
  return redirectResponse(`${url.origin}${base}${sep}${params.toString()}`, 303);
}

// GET /api/pay/portal — the buyer's subscription self-service on Waffo
// (cancel or change plan there; the pricing page links to this route).
export async function handlePortal(request, env) {
  const origin = new URL(request.url).origin;
  const { client, keysBound } = waffoClient(env);
  if (!keysBound) return errorJson(503, { error: "waffo_not_connected", detail: "The owner has not connected the payment account yet." });
  const info = await subjectFor(request, env);
  if (!info.subject) {
    return redirectResponse(`${origin}/api/auth/google/start?returnTo=${encodeURIComponent("/pricing/")}`, 303);
  }
  const storeId = String(env.WAFFO_STORE_ID || "");
  if (!storeId) return errorJson(503, { error: "store_missing", detail: "The store is not set up yet." });
  try {
    const portal = await client.auth.createCustomerPortalLink({ storeId, buyerIdentity: info.subject });
    const href = String(portal?.portalUrl || "");
    if (/^https:\/\//.test(href)) return redirectResponse(href, 303);
    return errorJson(502, { error: "portal_failed", detail: "Opening the subscription portal failed; write to us and we will help." });
  } catch {
    return errorJson(502, { error: "portal_failed", detail: "Opening the subscription portal failed; write to us and we will help." });
  }
}

// GET /api/pay/status — what QA and the Studio read: keys bound, which mode
// the checkout charges with, the project, the product ids checkout uses.
export async function handleStatus(env) {
  const { keysBound, mode } = waffoClient(env);
  let products = [];
  try {
    const ids = JSON.parse(String(env.PAYMENT_PRODUCT_IDS || "{}"));
    products = Object.values(ids).filter((v) => typeof v === "string");
  } catch {
    products = [];
  }
  return json({ keysBound, mode, project: env.SHIPSITE_PROJECT_ID || null, products });
}

// GET /api/pay/plan — what the caller's plan is and what every tier gives.
//   plain:      { paid, plan, cloud, limits, used, plans }
//   ?session_id: { status, plan, paid }  whether that purchase granted
// plans lists every tier's limits from the same numbers the Worker enforces,
// so the pricing page's claims and the metered route can never disagree.
export async function handlePlan(request, env) {
  const url = new URL(request.url);
  const session = url.searchParams.get("session_id");
  if (session) {
    let row = null;
    try {
      row = await env.DB.prepare("SELECT plan, status FROM orders WHERE waffo_ref = ?1").bind(String(session).slice(0, 200)).first();
    } catch {
      row = null;
    }
    if (row && row.status !== "paid" && row.status !== "refunded") {
      // Bounded authenticated plan refresh: only the buyer the order belongs
      // to may ask the Worker to retrieve and settle it server-side.
      try {
        const info = await subjectFor(request, env);
        if (info.subject && String(row.google_sub || "") === String(info.subject)) {
          const full = await env.DB.prepare("SELECT id, google_sub, plan, amount, status FROM orders WHERE waffo_ref = ?1").bind(String(session).slice(0, 200)).first();
          if (full) await retrieveSettledOrder(env, full);
          row = await env.DB.prepare("SELECT plan, status FROM orders WHERE waffo_ref = ?1").bind(String(session).slice(0, 200)).first();
        }
      } catch {
        // Report the stored status if retrieval failed.
      }
    }
    const status = row ? (row.status === "paid" ? "active" : row.status === "refunded" ? "refunded" : row.status === "canceled" ? "canceled" : "pending") : "pending";
    return json({ status, plan: row ? row.plan : null, paid: Boolean(row && row.status === "paid") });
  }

  const info = await subjectFor(request, env);
  const subject = info.subject;
  const ent = await resolveEntitlement(env, subject);
  let monthlyUsed = 0;
  let packUsed = 0;
  if (subject) {
    try {
      monthlyUsed = await getUsageUsed(env.DB, subject, monthKey());
      packUsed = await getUsageUsed(env.DB, subject, "pack");
    } catch {
      monthlyUsed = 0;
      packUsed = 0;
    }
  }
  const plans = {
    free: { limits: { device_swaps: "unlimited", cloud_swaps_per_month: 0 } },
    pack: { limits: { cloud_swaps: SWAPS_PER_PACK } },
    pro: { limits: { cloud_swaps_per_month: SWAPS_PER_MONTH } },
    "pro-annual": { limits: { cloud_swaps_per_month: SWAPS_PER_MONTH } },
  };
  const paid = Boolean(ent.plan);
  const limits =
    ent.plan === "pack"
      ? { cloud_swaps: SWAPS_PER_PACK }
      : ent.plan
        ? { cloud_swaps_per_month: SWAPS_PER_MONTH }
        : plans.free.limits;
  return json({
    tier: ent.plan || "free",
    cloud_uses_remaining: ent.left,
    cloud_uses_per_month: ent.plan && ent.plan !== "pack" ? SWAPS_PER_MONTH : 0,
    paid,
    plan: ent.plan,
    cloud: {
      allowed: ent.plan != null && (ent.left === null || ent.left > 0),
      remaining: ent.left,
      unit: "swaps",
      resets: ent.resets === "month" ? nextMonthKey() : "never",
    },
    limits,
    used: { monthly_swaps: monthlyUsed, pack_swaps: packUsed },
    plans,
  });
}

// POST /api/pay/webhook — Waffo's signed events. Verified with the SDK's
// embedded per-environment keys; a wrong signature is refused before anything
// is read. Grants only what an order in this database actually bought.
export async function handleWebhook(request, env) {
  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return errorJson(400, { error: "invalid_payload", detail: "Unreadable body." });
  }
  const signature = request.headers.get("x-waffo-signature") || request.headers.get("X-Waffo-Signature") || "";
  let event;
  try {
    event = verifyWebhook(raw, signature);
  } catch {
    return errorJson(400, { error: "invalid_signature", detail: "Signature verification failed." });
  }
  const data = (event && event.data) || {};
  const type = String((event && event.type) || "");
  const meta = (data.orderMetadata && typeof data.orderMetadata === "object" ? data.orderMetadata : {}) || {};
  const orderId = String(data.orderMerchantExternalId || meta.shipsite_order || "").slice(0, 64);
  const test = waffoClient(env).mode === "test" ? true : undefined;
  const amountFromEvent = Number(String(data.amount || "").replace(/[^0-9.]/g, ""));
  const isPayment = /order\.completed|payment_succeeded|checkout\.session\.completed|subscription\.activated|subscription\.renewed|subscription\.recovered/.test(type);
  const isRefund = /refund/.test(type);
  const isCanceled = /canceled|cancelled|expired/.test(type) && !isPayment;

  if (!orderId || (!isPayment && !isRefund && !isCanceled)) {
    // Events this site does not act on are acknowledged unread.
    return json({ received: true });
  }

  let order = null;
  try {
    order = await env.DB.prepare("SELECT id, google_sub, plan, amount, status FROM orders WHERE id = ?1").bind(orderId).first();
  } catch {
    order = null;
  }
  if (!order) return json({ received: true });

  if (isPayment) {
    const already = order.status === "paid";
    if (!already) {
      try {
        await env.DB.prepare("UPDATE orders SET status = 'paid', waffo_ref = COALESCE(NULLIF(?2, ''), waffo_ref) WHERE id = ?1 AND status <> 'paid'")
          .bind(orderId, String(data.orderId || ""))
          .run();
      } catch { /* grant still tried below */ }
    }
    const tier = String(order.plan || meta.shipsite_plan || "");
    if (["pack", "pro", "pro-annual"].includes(tier) && order.google_sub) {
      try {
        await env.DB
          .prepare("INSERT OR IGNORE INTO entitlements (subject, tier, order_id, created_at) VALUES (?1, ?2, ?3, ?4)")
          .bind(String(order.google_sub).slice(0, 128), tier, orderId, nowIso())
          .run();
      } catch { /* best effort; the plan route re-reads orders */ }
    }
    if (!already) {
      const amountUsd = Number.isFinite(amountFromEvent) && amountFromEvent > 0 ? amountFromEvent : Number(order.amount);
      await writeEvent(env, "purchase", "/api/pay/webhook", {
        plan: tier,
        amount_usd: Number.isFinite(amountUsd) ? amountUsd : undefined,
        ...(meta.shipsite_offer ? { offer: meta.shipsite_offer } : {}),
        test,
      });
      await writeEvent(env, "checkout_completed", "/api/pay/webhook", {
        plan_id: tier,
        ...(meta.shipsite_offer ? { offer_id: meta.shipsite_offer } : {}),
        order_id: orderId,
        provider: "waffo",
      });
    }
    return json({ received: true });
  }

  if (isRefund) {
    const wasRefunded = order.status === "refunded";
    try {
      await env.DB.prepare("UPDATE orders SET status = 'refunded' WHERE id = ?1 AND status <> 'refunded'").bind(orderId).run();
      await env.DB.prepare("DELETE FROM entitlements WHERE order_id = ?1").bind(orderId).run();
    } catch { /* best effort */ }
    if (!wasRefunded) {
      const amountUsd = Number.isFinite(amountFromEvent) && amountFromEvent > 0 ? amountFromEvent : Number(order.amount);
      await writeEvent(env, "refund", "/api/pay/webhook", { plan: order.plan, amount_usd: Number.isFinite(amountUsd) ? amountUsd : undefined, test });
    }
    return json({ received: true });
  }

  // A canceled-at-purchase order simply never granted; record the state.
  try {
    await env.DB.prepare("UPDATE orders SET status = 'canceled' WHERE id = ?1 AND status = 'created'").bind(orderId).run();
  } catch { /* best effort */ }
  return json({ received: true });
}

// GET /api/pay/plan — plan prices and the entry offer, for the pricing page.
// Everything else on GET is a method error (a browser is redirected home, a
// probe gets JSON).

export function payOrEventsGet(request) {
  return wantsHtml(request) ? redirectToHome(request) : errorJson(405, { error: "method_not_allowed" });
}

// GET /api/pay/diag — layered self-check of the selling path, the go-live
// acceptance the owner reads: 503 when the keys are missing, 403 when the key
// pair is refused, product_not_found when a tier's product does not resolve.
// Answers no secret value, only ids and names.
async function resolveTierProduct(client, id) {
  for (const q of ["onetimeProduct", "subscriptionProduct"]) {
    try {
      const res = await client.graphql.query({
        query: `query($id: String!) { ${q}(id: $id) { id name } }`,
        variables: { id },
      });
      const p = res && res.data && res.data[q];
      if (p && p.id) return { found: true, name: String(p.name || "") || null };
    } catch (err) {
      if (/40[13]|unauthor|forbidden|permission/i.test(String((err && err.message) || err || ""))) throw err;
    }
  }
  return { found: false, name: null };
}

export async function handleDiag(env) {
  const { keysBound, mode, client } = waffoClient(env);
  if (!keysBound) {
    return errorJson(503, { ok: false, layer: "keys", error: "keys_missing", mode });
  }
  const storeId = String(env.WAFFO_STORE_ID || "");
  if (!storeId) {
    return errorJson(503, { ok: false, layer: "store", error: "store_not_configured", mode });
  }
  let store = null;
  try {
    const res = await client.graphql.query({
      query: `query($s: String!) { store(id: $s) { id name status } }`,
      variables: { s: storeId },
    });
    store = (res && res.data && res.data.store) || null;
  } catch (err) {
    const message = String((err && err.message) || err || "");
    if (/40[13]|unauthor|forbidden|permission|auth/i.test(message)) {
      return errorJson(403, { ok: false, layer: "store", error: "store_auth_failed", mode });
    }
    return errorJson(502, { ok: false, layer: "store", error: "store_unreachable", mode });
  }
  if (!store || !store.id) {
    return errorJson(502, { ok: false, layer: "store", error: "store_not_found", mode });
  }
  const tiers = Object.keys(PLAN_PRICING).filter((t) => t !== "free");
  const products = {};
  const missing = [];
  try {
    for (const tier of tiers) {
      const id = productForTier(env, tier);
      if (!id) {
        products[tier] = { id: null, found: false, error: "unmapped" };
        missing.push(tier);
        continue;
      }
      const p = await resolveTierProduct(client, id);
      products[tier] = p.found ? { id, found: true, name: p.name } : { id, found: false, error: "product_not_found" };
      if (!p.found) missing.push(tier);
    }
  } catch (err) {
    return errorJson(403, { ok: false, layer: "products", error: "product_auth_failed", mode });
  }
  if (missing.length) {
    return errorJson(502, { ok: false, layer: "products", error: "product_not_found", mode, missing, products });
  }
  return json({
    ok: true,
    mode,
    project: env.SHIPSITE_PROJECT_ID || null,
    store: { id: store.id, name: store.name || null, status: store.status || null },
    products,
  });
}

// The /api/pay/* dispatcher api.mjs calls.
export async function handlePay(request, env, url, path) {
  const method = request.method;
  if (path === "/pay/plan" && method === "GET") return handlePlan(request, env);
  if (path === "/pay/status" && method === "GET") return handleStatus(env);
  if (path === "/pay/checkout" && method === "POST") return handleCheckout(request, env, url);
  if (path === "/pay/return" && method === "GET") return handleReturn(request, env, url);
  if (path === "/pay/portal" && method === "POST") return handlePortal(request, env, url);
  if (path === "/pay/webhook" && method === "POST") return handleWebhook(request, env);
  if (method === "GET") return payOrEventsGet(request);
  return wantsHtml(request) ? redirectToHome(request) : errorJson(405, { error: "method_not_allowed" });
}
