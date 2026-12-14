// POST /api/generate and GET /api/generate/:id — the swap itself.
// Contract: multipart form (personfile required; garfile / prompt / outfitpreset /
// sc / vy / op optional), anonymous 1/day by cookie, signed-in free 30/month,
// 402 over limit with the tier card data, 503 openai_not_connected when the
// owner has not added OPENAI_API_KEY. A failed run never consumes allowance.
// The PNG lands in R2 MEDIA for 7 days; result URLs are HMAC-signed and only
// ever returned to the visitor who submitted the job.

import {
  json, errorJson, randomId, hmacHex, hmacBytesHex, timingSafeEq, textValue, numberValue, imageDims,
  nowIso, dayKey, monthKey, nextDayKey, nextMonthKey, rateLimit, getCount, bumpCount,
} from "./util.mjs";
import { subjectInfo, newAnonId, anonSetCookie } from "./auth.mjs";
import { generateSwap } from "./provider.mjs";
import { PLANS, LIMITS, refLimitFor } from "./pay.mjs";

const ALLOW_ANON_DAILY = 1;
const ALLOW_FREE_MONTHLY = 30;
const MAX_UPLOAD = 15 * 1024 * 1024;
const MIME_OK = new Set(["image/jpeg", "image/png", "image/webp"]);
const PRESETS = {
  "white-tshirt": "plain white cotton T-shirt",
  "black-tshirt": "plain black T-shirt",
  "grey-hoodie": "grey hoodie",
  "navy-dress": "navy dress",
  "brown-jacket": "brown jacket",
  // Older preset names still resolve for calls made before the 2026-12 rework.
  "t-shirt": "plain cotton T-shirt",
  hoodie: "hoodie",
  jacket: "jacket",
  suit: "well-fitting suit",
  dress: "dress",
  blouse: "blouse",
  skirt: "skirt",
  gown: "evening gown",
};

function isFile(value) {
  return Boolean(value && typeof value === "object" && typeof value.arrayBuffer === "function" && value.size > 0);
}

function sizeFor(dims) {
  if (!dims || !dims.w || !dims.h) return "1024x1024";
  const ratio = dims.w / dims.h;
  if (ratio > 1.15) return "1536x1024";
  if (ratio < 0.87) return "1024x1536";
  return "1024x1024";
}

/** The visitor's three inputs fold into one edit prompt. The sliders keep their comp meanings. */
function composePrompt({ preset, prompt, hasGarment, sc, vy, op, rotation }) {
  const parts = [];
  if (hasGarment) {
    parts.push("Replace the clothing of the person in the first image with the outfit shown in the second image (a garment reference). Match that garment's cut, colour and details.");
    if (prompt) parts.push(`Extra style note from the visitor: "${prompt}".`);
  } else if (prompt) {
    // A written description is the outfit itself when no garment image is given.
    parts.push(`Replace the person's clothing with: ${prompt}.`);
  } else if (preset) {
    parts.push(`Replace the person's clothing with a well-fitting ${PRESETS[preset]}.`);
  } else {
    parts.push("Replace the person's clothing with a smart casual outfit of good quality.");
  }
  if (sc != null) {
    if (sc < 55) parts.push("The new outfit covers less of the body, a cropped or shorter look.");
    else if (sc > 105) parts.push("The new outfit covers the body fully, head to toe.");
  }
  if (vy != null) {
    if (vy > 70) parts.push("Interpret the outfit boldly, with an editorial feel.");
    else if (vy < 30) parts.push("Stay very close to the original photo's mood and style.");
  }
  if (op != null && op < 65) parts.push("Blend the boundary between the outfit and the photo conservatively.");
  if (hasGarment && rotation != null && rotation !== 0) {
    parts.push(
      `Tilt the reference garment in the result by about ${Math.abs(rotation)} degrees ${rotation > 0 ? "clockwise" : "counter-clockwise"}.`
    );
  }
  parts.push("Keep the same person: identical face, hair, pose, expression, body and background. Photorealistic, natural light, no text or watermark.");
  return parts.join(" ");
}

export async function handleGeneratePost(request, env) {
  const info = await subjectInfo(request, env);
  const anon = info.tier === "free-anonymous";
  let subject = info.subject;
  let extra = {};
  if (!subject) {
    const id = newAnonId();
    subject = `anon:${id}`;
    extra = { "set-cookie": anonSetCookie(id) };
  }
  if (!rateLimit(request, "generate", anon ? 10 : 30)) {
    return errorJson(429, { error: "rate_limited", detail: "Too many requests; try again in a minute." }, extra);
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    return errorJson(400, { error: "invalid_input", detail: "Send the photo as multipart form data." }, extra);
  }
  const person = form.get("personfile") ?? form.get("person");
  if (!isFile(person)) {
    return errorJson(400, { error: "invalid_input", detail: "personfile: a photo of the person is required." }, extra);
  }
  if (person.size > MAX_UPLOAD) return errorJson(413, { error: "file_too_large", detail: "The photo is over 15 MB." }, extra);
  if (!MIME_OK.has(String(person.type || ""))) {
    return errorJson(415, { error: "unsupported_format", detail: "Use a JPG, PNG or WebP photo." }, extra);
  }
  const garment = form.get("garfile") ?? form.get("reference");
  const hasGarment = isFile(garment);
  if (hasGarment) {
    if (garment.size > MAX_UPLOAD) return errorJson(413, { error: "file_too_large", detail: "The garment image is over 15 MB." }, extra);
    if (!MIME_OK.has(String(garment.type || ""))) {
      return errorJson(415, { error: "unsupported_format", detail: "The garment image must be a JPG, PNG or WebP photo." }, extra);
    }
  }
  const prompt = textValue(form.get("prompt") ?? form.get("description"), 400);
  if (prompt === undefined) return errorJson(400, { error: "invalid_input", detail: "The description is too long (400 characters at most)." }, extra);
  const presetRaw = textValue(form.get("outfitpreset") ?? form.get("preset"), 40);
  const preset = presetRaw && Object.prototype.hasOwnProperty.call(PRESETS, presetRaw) ? presetRaw : null;
  const sc = numberValue(form.get("sc") ?? form.get("size"), 30, 160);
  const vy = numberValue(form.get("vy"), 10, 90);
  const op = numberValue(form.get("op") ?? form.get("blend"), 40, 90);
  const rotation = numberValue(form.get("rotation"), -45, 45);
  // The copy switch beside the upload control (/privacy/): "0"/"off" = delete the
  // uploads as soon as the job finishes; anything else (or absent) = on.
  const keepFile = textValue(form.get("keepfile"), 6) !== "0";

  // Allowance first (the contract's order), then the key check. A run that
  // fails anywhere below here has consumed nothing.
  let kind = anon ? "daily" : "monthly";
  let period = anon ? dayKey() : monthKey();
  let limit = anon ? ALLOW_ANON_DAILY : ALLOW_FREE_MONTHLY;
  let used = await getCount(env.DB, subject, kind, period);
  if (!anon && used >= limit) {
    const packUsed = await getCount(env.DB, subject, "pack", "pack");
    if (packUsed < ALLOW_PACK_TOTAL) {
      kind = "pack";
      period = "pack";
      limit = ALLOW_PACK_TOTAL;
      used = packUsed;
    }
  }
  if (used >= limit) {
    return errorJson(
      402,
      {
        error: "allowance_exhausted",
        plan: anon ? "free-anonymous" : "free",
        resets: kind === "daily" ? nextDayKey() : nextMonthKey(),
        tiers: ["starter", "pro", "pack-60"].map((id) => ({
          id,
          name: PLANS[id].label,
          price_usd: PLANS[id].price_usd,
          intro_price_usd: PLANS[id].intro_offer ? PLANS[id].intro_offer.price_usd : undefined,
          generations: PLANS[id].swaps_per_month ?? PLANS[id].swaps,
        })),
      },
      extra
    );
  }
  // Provider connection: the engine is switchable (GENERATE_PROVIDER = openai | fal),
  // and fal falls back to OpenAI when its key is not connected yet.
  const paid = kind === "pack";
  const quality = paid ? "medium" : "low"; // free tier always runs the lowest quality tier
  const provider = env.GENERATE_PROVIDER === "fal" ? "fal" : "openai";
  const connected = provider === "fal" ? Boolean((env.FAL_API_KEY && env.FAL_BASE_URL) || env.OPENAI_API_KEY) : Boolean(env.OPENAI_API_KEY);
  if (!connected) {
    return errorJson(
      503,
      provider === "fal"
        ? { error: "provider_not_connected", detail: "The owner has not added FAL_API_KEY or OPENAI_API_KEY yet, so swaps are paused." }
        : { error: "openai_not_connected", detail: "The owner has not added OPENAI_API_KEY yet, so swaps are paused." },
      extra
    );
  }

  // Owner's cost ceiling: a global hard cap on free generations per day,
  // checked before any provider call is made. Paid packs do not consume it
  // (a pack carries its own revenue, and a paid run must never 402).
  if (!paid) {
    const capRaw = Number(env.FREE_DAILY_GENERATION_CAP);
    const cap = Number.isFinite(capRaw) && capRaw >= 0 ? Math.floor(capRaw) : 50;
    const globalUsed = await getCount(env.DB, "all", "global", dayKey());
    if (globalUsed >= cap) {
      return errorJson(
        402,
        { error: "daily_cap_reached", detail: "Today's free generation quota is used up — please come back tomorrow.", resets: nextDayKey() },
        extra
      );
    }
  }

  const personBytes = new Uint8Array(await person.arrayBuffer());
  const dims = imageDims(personBytes);
  const garmentBytes = hasGarment ? new Uint8Array(await garment.arrayBuffer()) : null;
  const composedPrompt = composePrompt({ preset, prompt, hasGarment, sc, vy, op, rotation });

  // Fingerprint dedupe (owner cost hardening): identical inputs — person +
  // garment + prompt + quality — return the stored result with no second
  // provider call and no allowance spent. Rows die with the 7-day R2 retention.
  const fp = await hmacBytesHex(String(env.MEDIA_SIGNING_KEY || ""), [
    personBytes, "\u0000", garmentBytes || new Uint8Array(0), "\u0000", composedPrompt, "\u0000", quality,
  ]);
  if (fp) {
    const hit = await env.DB
      .prepare("SELECT result_key, created_at FROM fingerprint_cache WHERE fp = ?1")
      .bind(fp)
      .first()
      .catch(() => null);
    if (hit && hit.result_key && /^r\//.test(String(hit.result_key)) && new Date(String(hit.created_at)).getTime() > Date.now() - 7 * 86400000) {
      const sig = await hmacHex(String(env.MEDIA_SIGNING_KEY || ""), hit.result_key);
      return json(
        { job_id: null, status: "done", cached: true, result_url: `/api/media/${hit.result_key}?sig=${sig}`, remaining: Math.max(0, limit - used) },
        200,
        extra
      );
    }
  }

  const result = await generateSwap(env, {
    personBytes,
    personType: person.type,
    garmentBytes,
    garmentType: hasGarment ? garment.type : null,
    prompt: composedPrompt,
    size: sizeFor(dims),
    quality,
    paid,
  });
  if (result.error) {
    return errorJson(502, { error: "generation_failed", detail: String(result.detail || "The image service failed.").slice(0, 300) }, extra);
  }

  const jobId = randomId("g");
  const key = `r/${jobId}.png`;
  try {
    await env.MEDIA.put(key, result.bytes, { httpMetadata: { contentType: result.contentType || "image/png" } });
  } catch {
    return errorJson(500, { error: "storage_unavailable", detail: "Storing the result failed; nothing was charged." }, extra);
  }
  // Keeping uploads is best effort; the swap itself is unaffected when the
  // quality-test copy cannot be stored.
  let uploadKeys = null;
  if (keepFile) {
    const ext = (t) => (t === "image/png" ? "png" : t === "image/webp" ? "webp" : "jpg");
    const kept = [];
    try {
      const personKey = `p/${jobId}-person.${ext(String(person.type))}`;
      await env.MEDIA.put(personKey, personBytes, { httpMetadata: { contentType: String(person.type) } });
      kept.push(personKey);
      if (garmentBytes) {
        const garmentKey = `p/${jobId}-garment.${ext(String(garment.type))}`;
        await env.MEDIA.put(garmentKey, garmentBytes, { httpMetadata: { contentType: String(garment.type) } });
        kept.push(garmentKey);
      }
      uploadKeys = JSON.stringify(kept);
    } catch {
      /* best effort */
    }
  }
  await env.DB
    .prepare("INSERT INTO generations (id, subject, status, r2_key, upload_keys, created_at, expires_at) VALUES (?1, ?2, 'done', ?3, ?4, ?5, ?6)")
    .bind(jobId, subject, key, uploadKeys, nowIso(), new Date(Date.now() + 7 * 86400000).toISOString())
    .run();
  await bumpCount(env.DB, subject, kind, period);
  // The global free cap counts free runs only (paid packs carry their own
  // revenue), and it is bumped only after the result is stored — a failed run
  // consumes nothing.
  if (!paid) await bumpCount(env.DB, "all", "global", dayKey());
  // The fingerprint is cached only after success, so a failed run dedupes nothing.
  if (fp) {
    try {
      await env.DB
        .prepare("INSERT INTO fingerprint_cache (fp, result_key, created_at) VALUES (?1, ?2, ?3) ON CONFLICT (fp) DO UPDATE SET result_key = ?2, created_at = ?3")
        .bind(fp, key, nowIso())
        .run();
    } catch {
      /* dedupe cache is best effort */
    }
  }
  try {
    await cleanupExpired(env);
  } catch {
    /* cleanup is best effort */
  }
  const sig = await hmacHex(String(env.MEDIA_SIGNING_KEY || ""), key);
  return json({ job_id: jobId, status: "done", result_url: `/api/media/${key}?sig=${sig}`, remaining: Math.max(0, limit - used - 1), ...(result.note ? { note: String(result.note).slice(0, 200) } : {}) }, 200, extra);
}

export async function handleGenerateGet(request, env, id) {
  if (!rateLimit(request, "generate-get", 60)) return errorJson(429, { error: "rate_limited", detail: "Too many requests." });
  const info = await subjectInfo(request, env);
  if (!info.subject) return errorJson(404, { error: "not_found" });
  const row = await env.DB.prepare("SELECT id, subject, status, r2_key FROM generations WHERE id = ?1").bind(id).all();
  const generation = row.results?.[0];
  if (!generation || generation.subject !== info.subject) return errorJson(404, { error: "not_found" });
  const out = { job_id: generation.id, status: generation.status, result_url: null, error: null };
  if (generation.status === "done" && generation.r2_key) {
    const sig = await hmacHex(String(env.MEDIA_SIGNING_KEY || ""), generation.r2_key);
    out.result_url = `/api/media/${generation.r2_key}?sig=${sig}`;
  }
  return json(out);
}

/** Serve a signed result PNG. Possession of the signed URL is the capability; the URL is only ever handed to its submitter. */
export async function handleMedia(request, env, key) {
  if (!/^r\/g_[0-9a-f]+\.png$/.test(key)) return errorJson(404, { error: "not_found" });
  const sig = new URL(request.url).searchParams.get("sig") || "";
  const expected = await hmacHex(String(env.MEDIA_SIGNING_KEY || ""), key);
  if (!sig || !timingSafeEq(sig, expected)) return errorJson(403, { error: "bad_signature" });
  const object = await env.MEDIA.get(key);
  if (!object) return errorJson(404, { error: "not_found" });
  return new Response(object.body, {
    status: 200,
    headers: {
      "content-type": object.httpMetadata?.contentType || "image/png",
      "cache-control": "private, max-age=3600",
    },
  });
}

/** The retention promise, enforced: results and kept upload copies older than 7
 * days are deleted from R2 and the table — and a row leaves the table only once
 * its objects are verifiably gone (the deletion is checked). */
export async function cleanupExpired(env) {
  const now = nowIso();
  const expired = await env.DB
    .prepare("SELECT id, r2_key, upload_keys FROM generations WHERE expires_at < ?1 LIMIT 50")
    .bind(now)
    .all();
  const cleared = [];
  for (const row of expired.results || []) {
    const keys = [row.r2_key];
    try {
      for (const k of JSON.parse(String(row.upload_keys || "[]"))) keys.push(String(k));
    } catch {
      /* unreadable list: nothing extra to delete */
    }
    let allGone = true;
    for (const key of keys.filter(Boolean)) {
      try { await env.MEDIA.delete(key); } catch { /* best effort */ }
      try {
        if (await env.MEDIA.head(key)) allGone = false;
      } catch {
        /* head failing counts as gone */
      }
    }
    if (allGone) cleared.push(row.id);
  }
  for (let i = 0; i < cleared.length; i += 25) {
    const chunk = cleared.slice(i, i + 25);
    await env.DB
      .prepare(`DELETE FROM generations WHERE id IN (${chunk.map((_, n) => `?${n + 1}`).join(", ")})`)
      .bind(...chunk)
      .run();
  }
  // The dedupe cache dies with the same 7-day retention as its results.
  try {
    await env.DB
      .prepare("DELETE FROM fingerprint_cache WHERE created_at < ?1")
      .bind(new Date(Date.now() - 7 * 86400000).toISOString())
      .run();
  } catch {
    /* best effort */
  }
}
