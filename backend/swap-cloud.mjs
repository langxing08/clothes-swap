// The paid cloud lane (backend contract):
//   POST /api/swap/cloud    — signed-in buyers only; photos as data URIs to
//                             the provider (api.openai.com); one credit per
//                             started swap, refunded when it fails (失败不扣额度).
//   GET  /api/swap/jobs/:id — the caller's own job only; anyone else's 404.
//   GET  /api/swap/presets  — public preset metadata (probe-safe).
// The anonymous daily allowance is 0: a visitor without a session answers
// 401 sign_in_required. A missing owner key answers 503
// api_key_missing. Over allowance: 429 quota_exceeded. Rate limit:
// 10 per minute per visitor. Job rows (and the result pointer) expire after
// 7 days; expired rows are purged as new jobs arrive.

import { errorJson, json, nowIso, randomId, rateLimit } from "./util.mjs";
import { subjectFor } from "./auth.mjs";
import { resolveEntitlement, consumeSwap, refundSwap } from "./entitlement.mjs";
import { createPrediction, getPrediction, firstOutputUrl, openaiConnected } from "./openai.mjs";
import { scanPrompt } from "./content-safety.mjs";

const MAX_PHOTO_CHARS = 4 * 1024 * 1024; // one data URI per photo (~3 MB image)
const MAX_DESCRIPTION = 600;
const JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// The three outfit presets the cloud lane ships (backend contract be-8).
const PRESETS = [
  { id: "leather", label: "Black leather jacket and jeans" },
  { id: "dress", label: "White summer dress" },
  { id: "suit", label: "Grey business suit" },
];

export function handleSwapPresets() {
  return json({ presets: PRESETS });
}

function isDataUri(value) {
  return (
    typeof value === "string" &&
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(value)
  );
}

async function purgeExpiredJobs(env) {
  try {
    await env.DB.prepare("DELETE FROM swap_jobs WHERE expires_at < ?1").bind(nowIso()).run();
  } catch {
    /* best effort */
  }
}

export async function handleSwapCloudPost(request, env) {
  const info = await subjectFor(request, env);
  if (!info.subject) {
    return errorJson(401, { error: "sign_in_required", detail: "Cloud swaps are part of the paid plans; sign in first." });
  }

  let body = null;
  try {
    body = await request.json();
  } catch {
    return errorJson(400, { error: "invalid_input", detail: "The body must be JSON." });
  }
  const person = isDataUri(body?.person_photo) && body.person_photo.length <= MAX_PHOTO_CHARS ? body.person_photo : null;
  const source = body?.outfit_source;
  const validSource = source === "preset" || source === "reference" || source === "description";
  if (!person || !validSource) {
    return errorJson(400, {
      error: "invalid_input",
      detail: "Send person_photo as an image data URI and outfit_source as preset, reference or description.",
    });
  }
  let reference = null;
  let prompt = "";
  if (source === "reference") {
    reference = isDataUri(body?.reference_garment) && body.reference_garment.length <= MAX_PHOTO_CHARS ? body.reference_garment : null;
    if (!reference) {
      return errorJson(400, { error: "invalid_input", detail: "outfit_source reference needs reference_garment as an image data URI." });
    }
  } else if (source === "description") {
    prompt = String(body?.outfit_description || "").trim();
    if (!prompt || prompt.length > MAX_DESCRIPTION) {
      return errorJson(400, { error: "invalid_input", detail: "outfit_source description needs outfit_description (1-600 characters)." });
    }
  }

  if (!openaiConnected(env)) {
    return errorJson(503, { error: "api_key_missing", detail: "Cloud swaps are paused: the owner has not added LLM_API_KEY yet." });
  }

  if (!rateLimit(request, "swap-cloud", 10)) {
    return errorJson(429, { error: "rate_limited", detail: "Too many swaps in a minute; try again shortly." });
  }

  const ent = await resolveEntitlement(env, info.subject);
  if (!ent.plan || ent.left <= 0) {
    return errorJson(429, { error: "quota_exceeded", detail: "No cloud swaps left on your plan." });
  }

  const presetLabel = source === "preset" ? String(body?.preset || "").trim() : "";
  if (source === "preset" && (!presetLabel || presetLabel.length > 80)) {
    return errorJson(400, { error: "invalid_input", detail: "outfit_source preset needs a preset id." });
  }

  // Waffo content-safety gate: every generation path is scanned before any
  // prediction is created. Block or review never reaches the provider and no
  // credit is consumed (consumeSwap still runs only after the job is created).
  const scannedText =
    source === "description"
      ? prompt
      : source === "preset"
        ? PRESETS.find((p) => p.id === presetLabel)?.label || presetLabel
        : "Swap the garment from the uploaded reference photo onto the person in the photo";
  const { verdict } = await scanPrompt(env, scannedText);
  if (verdict.action === "block") {
    return errorJson(422, {
      error: "content_blocked",
      detail: "This request doesn't meet our content guidelines, so the swap was not started. Nothing was charged.",
    });
  }
  if (verdict.action !== "allow") {
    return errorJson(503, {
      error: "content_review_pending",
      detail: "The content check is temporarily unavailable, so we paused this swap. Please try again in a few minutes.",
    });
  }

  const input = {
    image: person,
    ...(reference ? { garment: reference } : {}),
    ...(prompt ? { prompt } : {}),
    ...(presetLabel ? { prompt: PRESETS.find((p) => p.id === presetLabel)?.label || presetLabel } : {}),
  };

  let prediction;
  try {
    prediction = await createPrediction(env, input);
  } catch {
    return errorJson(502, { error: "provider_failed", detail: "The swap provider did not accept the job; nothing was charged." });
  }
  const outcome = firstOutputUrl(prediction);
  const done = prediction.status === "succeeded" && Boolean(outcome);

  const jobId = randomId("job");
  const expiresAt = new Date(Date.now() + JOB_TTL_MS).toISOString();
  try {
    await env.DB
      .prepare("INSERT INTO swap_jobs (id, user_id, status, provider_job_id, result_url, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
      .bind(jobId, info.subject, done ? "succeeded" : "processing", String(prediction.id).slice(0, 120), done ? outcome : null, nowIso(), expiresAt)
      .run();
    await consumeSwap(env, info.subject, ent.plan);
  } catch {
    return errorJson(502, { error: "job_failed", detail: "The swap could not be recorded; nothing was charged." });
  }
  await purgeExpiredJobs(env);

  return json({ job_id: jobId, status: done ? "succeeded" : "processing", credits_remaining: Math.max(0, ent.left - 1) });
}

export async function handleSwapJobGet(request, env, jobId) {
  const info = await subjectFor(request, env);
  if (!info.subject) {
    return errorJson(401, { error: "sign_in_required", detail: "Sign in to see your swap jobs." });
  }
  let row = null;
  try {
    row = await env.DB
      .prepare("SELECT id, status, provider_job_id, result_url, expires_at FROM swap_jobs WHERE id = ?1 AND user_id = ?2")
      .bind(String(jobId || "").slice(0, 80), info.subject)
      .first();
  } catch {
    row = null;
  }
  if (!row) return errorJson(404, { error: "not_found", detail: "No such swap job." });

  let status = String(row.status || "processing");
  let resultUrl = row.result_url || null;
  if (status === "processing" && openaiConnected(env) && row.provider_job_id) {
    try {
      const prediction = await getPrediction(env, row.provider_job_id);
      if (prediction.status === "succeeded") {
        const outcome = firstOutputUrl(prediction);
        if (outcome) {
          status = "succeeded";
          resultUrl = outcome;
          await env.DB.prepare("UPDATE swap_jobs SET status = ?2, result_url = ?3 WHERE id = ?1").bind(row.id, "succeeded", outcome).run();
        } else {
          status = "failed";
          await env.DB.prepare("UPDATE swap_jobs SET status = ?2 WHERE id = ?1").bind(row.id, "failed").run();
          const ent = await resolveEntitlement(env, info.subject);
          await refundSwap(env, info.subject, ent.plan);
        }
      } else if (prediction.status === "failed" || prediction.status === "canceled") {
        status = "failed";
        await env.DB.prepare("UPDATE swap_jobs SET status = ?2 WHERE id = ?1").bind(row.id, "failed").run();
        const ent = await resolveEntitlement(env, info.subject);
        await refundSwap(env, info.subject, ent.plan);
      }
    } catch {
      /* transient provider error: stay processing; the client polls again */
    }
  }

  const payload = { job_id: row.id, status, expires_at: row.expires_at };
  if (status === "succeeded" && resultUrl) payload.result_url = resultUrl;
  return json(payload);
}
