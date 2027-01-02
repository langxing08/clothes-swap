// POST /api/_site/contact — the contact form's storage (D1), rate limited.
// POST /api/_site/events — the measurement kit's sink: name, path, small props
// and the kit's session id (sid) when measurement mode is "session".
//
// Contact rows follow the Studio inbox contract: id = "msg_" + 16 lowercase
// hex, path = the page it was sent from, payload = a JSON object with name,
// email, message and any other field, created_at = ISO time. Rows in another
// shape never reach the owner's inbox.

import { json, errorJson, redirectToHome, wantsHtml, rateLimit, hashIp, nowIso } from "./util.mjs";

const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HEX = crypto.getRandomValues.bind(crypto);

function newMessageId() {
  const bytes = new Uint8Array(8);
  HEX(bytes);
  return "msg_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function readBody(request) {
  const type = (request.headers.get("content-type") || "").toLowerCase();
  if (type.includes("application/json")) {
    try {
      return await request.json();
    } catch {
      return {};
    }
  }
  if (type.includes("form")) {
    try {
      return Object.fromEntries(await request.formData());
    } catch {
      return {};
    }
  }
  return {};
}

export async function handleContact(request, env) {
  // QA's requests carry an x-shipsite-qa-visit header naming the visit; on a
  // preview key the per-visitor rate limit keys on that header when present,
  // never on the address alone (the runner's address is shared).
  const visit = request.headers.get("x-shipsite-qa-visit");
  if (!rateLimit(request, "contact", 5, 600000, visit ? `visit:${visit}` : undefined)) {
    return errorJson(429, { error: "rate_limited", detail: "Too many messages from this address; try again later." });
  }
  const body = await readBody(request);
  const email = String(body.email ?? "").trim();
  const message = String(body.message ?? "").trim();
  if (!EMAIL_OK.test(email)) return errorJson(400, { error: "invalid_input", detail: "A valid email is needed so the owner can reply." });
  if (!message) return errorJson(400, { error: "invalid_input", detail: "Write a short message." });
  if (message.length > 5000) return errorJson(400, { error: "invalid_input", detail: "The message is too long (5000 characters at most)." });

  // The Studio inbox reads name, email, message; other simple fields ride along.
  const payload = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "path" || key === "hp") continue;
    if (typeof value === "string" || typeof value === "number") payload[key] = String(value).slice(0, 5000);
  }
  payload.email = email.slice(0, 200);
  payload.message = message;

  const ip = await hashIp(request, String(env.MEDIA_SIGNING_KEY || ""));
  try {
    await env.DB
      .prepare("INSERT INTO shipsite_contact_messages (id, path, payload, ip_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(newMessageId(), String(body.path ?? "/").slice(0, 300), JSON.stringify(payload), ip, nowIso())
      .run();
  } catch {
    return errorJson(500, { error: "storage_unavailable", detail: "Storing the message failed; please try again later." });
  }
  return json({ ok: true, stored: true });
}

const EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;
// The funnel's money events are the Worker's to record (checkout_started after
// the provider checkout exists, purchase after verified payment); the browser
// route refuses them so a page can never mint one.
const WORKER_OWNED = /^(?:checkout_|purchase|refund|paid_task)/;

// The table's id contract: "evs_" + 16 lowercase hex for every row the Worker writes.
const newEventId = () => "evs_" + Array.from(HEX(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

export async function handleEvents(request, env) {
  const body = await readBody(request);
  const name = String(body.name ?? "");
  const path = String(body.path ?? "/");
  if (!EVENT_NAME.test(name) || WORKER_OWNED.test(name)) return errorJson(400, { error: "invalid_input", detail: "Bad event name." });
  if (path.length > 300) return errorJson(400, { error: "invalid_input", detail: "Bad path." });
  let props = null;
  if (body.props && typeof body.props === "object") {
    try {
      props = JSON.stringify(body.props).slice(0, 800);
    } catch {
      props = null;
    }
  }
  try {
    const sid = typeof body.sid === "string" && /^[0-9a-f]{16}$/.test(body.sid) ? body.sid : "";
    await env.DB
      .prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
      .bind(newEventId(), name, path.slice(0, 300), props, nowIso(), sid)
      .run();
  } catch {
    // Measurement must never break a page: accept and drop when storage hiccups.
  }
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export function contactOrEventsGet(request) {
  return wantsHtml(request) ? redirectToHome(request) : errorJson(405, { error: "method_not_allowed" });
}

// GET /api/_site/stats — the trust numbers the pricing page shows beside the
// offer: how many swaps really finished here in the last 7 days. A
// generations row is written only after a swap succeeded, so the count is
// real results only; rows expire with the 7-day retention, so the window
// stays honest even between cleanups. One aggregate number, no PII.
export async function handleStats(env) {
  let results7d = 0;
  try {
    const row = await env.DB
      .prepare("SELECT COUNT(*) AS c FROM generations WHERE created_at >= ?1")
      .bind(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
      .first();
    if (row && typeof row.c === "number") results7d = row.c;
  } catch {
    // The counter is honest by omission: with storage down it reports 0 and
    // the page simply hides it rather than showing a made-up number.
  }
  return json({ results7d }, 200, { "cache-control": "public, max-age=300" });
}
