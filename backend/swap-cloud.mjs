// POST /api/swap/cloud — the paid cloud lane, synchronous (backend contract).
// One request, one answer: { result_png, swaps_remaining }. Check order is the
// contract's: anonymous or free-tier → 402 upgrade_required (pointing at the
// paid plans), exhausted quota → 403 quota_exhausted, missing key → 503
// OPENAI_API_KEY_not_connected. The owner has not added OPENAI_API_KEY yet, and
// until the business case is validated the cloud lane stays closed (owner
// decision) — the UI presents the cloud plans as opening soon and the free
// on-device lane remains the product visitors use. Inputs are forwarded to the
// provider only for the duration of the call: nothing lands in any storage.
// A credit is consumed only after a successful generation (owner: 失败不扣额度).
// GET /api/swap/presets lists the preset outfits (be-8).

import { errorJson, json, textValue } from "./util.mjs";
import { subjectFor } from "./auth.mjs";
import { resolveEntitlement, consumeSwap } from "./entitlement.mjs";
import { scanPrompt } from "./content-safety.mjs";

const OPENAI_EDIT_URL = "https://api.openai.com/v1/images/edits";
const OPENAI_MODEL = "gpt-image-1";
const OPENAI_TIMEOUT_MS = 100_000; // bounded: the swap lands or fails inside this window (P49)
const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const MAX_DESCRIPTION = 600;

// be-8: three preset outfits, keyed by the ids the tool's cloud lane sends.
const PRESETS = [
  { id: "leather", label: "a black leather jacket over a plain tee" },
  { id: "dress", label: "a knee-length summer dress" },
  { id: "suit", label: "a navy business suit with a white shirt" },
];

export function handleSwapPresets() {
  return json({ presets: PRESETS });
}

function presetLabelFor(id) {
  const preset = PRESETS.find((p) => p.id === id);
  if (preset) return preset.label;
  return String(id || "").replace(/[-_]+/g, " ").trim();
}

function isImageFile(value) {
  return value instanceof File && /^image\//.test(value.type) && value.size > 0 && value.size <= MAX_PHOTO_BYTES;
}

async function openAiEdit({ key, personFile, garmentFile, prompt }) {
  const form = new FormData();
  form.append("model", OPENAI_MODEL);
  form.append("prompt", prompt);
  form.append("size", "1024x1536");
  form.append("input_fidelity", "high");
  form.append("image", personFile, personFile.name || "person.png");
  if (garmentFile) form.append("image[]", garmentFile, garmentFile.name || "garment.png");
  const response = await fetch(OPENAI_EDIT_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(`openai_${response.status}:${detail}`);
  }
  const data = await response.json();
  const b64 = data?.data?.[0]?.b64_json;
  if (!b64) throw new Error("openai_empty_result");
  return `data:image/png;base64,${b64}`;
}

export async function handleSwapCloudPost(request, env) {
  const info = await subjectFor(request, env);
  if (!info?.subject) {
    return errorJson(402, {
      error: "upgrade_required",
      detail: "Cloud swaps come with the paid plans. The free on-device swap needs no account.",
    });
  }

  const ent = await resolveEntitlement(env, info.subject);
  if (!ent.plan) {
    return errorJson(402, {
      error: "upgrade_required",
      detail: "Cloud swaps come with the paid plans. The free on-device swap needs no account.",
    });
  }
  if (typeof ent.left === "number" && ent.left <= 0) {
    return errorJson(403, {
      error: "quota_exhausted",
      detail: "No cloud swaps left on your plan this period.",
    });
  }

  const key = env.OPENAI_API_KEY;
  if (!key) {
    return errorJson(503, {
      error: "OPENAI_API_KEY_not_connected",
      detail: "The cloud lane is not connected yet. The free on-device swap is unaffected.",
    });
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return errorJson(400, { error: "invalid_input", detail: "The body must be multipart form data." });
  }

  const person = form.get("person_image");
  if (!isImageFile(person)) {
    return errorJson(400, { error: "invalid_input", detail: "Send person_image as an image file of up to 12 MB." });
  }

  const garment = form.get("garment_image");
  const reference = isImageFile(garment) ? garment : null;
  const description = textValue(form.get("description"), MAX_DESCRIPTION) || "";
  const presetId = textValue(form.get("preset"), 80) || "";

  let outfitWords = "";
  if (reference) {
    outfitWords = "the garment shown in the second image";
  } else if (description) {
    outfitWords = description;
  } else if (presetId) {
    outfitWords = presetLabelFor(presetId);
  }
  if (!outfitWords) {
    return errorJson(400, {
      error: "invalid_input",
      detail: "Send garment_image, description, or preset to say what to wear.",
    });
  }

  // The Waffo content-safety scan runs before any generation (owner request):
  // a block never reaches the provider and consumes nothing; a review pauses
  // the swap instead of silently generating.
  const { verdict } = await scanPrompt(
    env,
    `Change the clothing worn by the person in the photo to ${outfitWords}. Keep the person's face, pose and background unchanged.`
  );
  if (verdict.action === "block") {
    return errorJson(422, {
      error: "content_blocked",
      detail: "This request doesn't meet our content guidelines, so the swap was not started. Nothing was charged.",
    });
  }
  if (verdict.action !== "allow") {
    return errorJson(503, {
      error: "content_review_pending",
      detail: "The content check is temporarily unavailable, so this swap was paused. Nothing was charged — please try again shortly.",
    });
  }

  let resultPng;
  try {
    resultPng = await openAiEdit({
      key,
      personFile: person,
      garmentFile: reference,
      prompt: `Replace the clothing the person in the first image is wearing with ${outfitWords}. Photorealistic result: same person, same face, same pose, same lighting and background.`,
    });
  } catch (err) {
    // Provider failure: the credit is not consumed (owner: 失败不扣额度).
    return errorJson(502, { error: "provider_failed", detail: String(err?.message || err).slice(0, 200) });
  }

  const left = await consumeSwap(env, info.subject, ent.plan);
  return json({ result_png: resultPng, swaps_remaining: typeof left === "number" ? left : null });
}
