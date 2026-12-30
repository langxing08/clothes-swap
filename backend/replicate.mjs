// The cloud generate path's provider client — api.replicate.com, the image
// service the approved backend contract names for this operation. The owner's
// key (REPLICATE_API_TOKEN, Site API catalog) is a Worker secret: without it
// the metered route answers 503 replicate_not_connected and shows its
// not-connected state, never a fallback to another service (the owner has
// decided no paid API is connected until the business case is validated, so
// no key sits on the Workers yet).
// REPLICATE_IMAGE_MODEL pins the open try-on model (CatVTON-class; default
// cuuupid/idm-vton, inputs human_img + garm_img, verified live on Replicate).
// REPLICATE_TEXT_IMAGE_MODEL pins the garment-sketch model used when the
// outfit is given as a description instead of a reference photo — the try-on
// model is image-conditional, so the description is first turned into a flat
// garment image, also on api.replicate.com with the same owner key. Both vars
// carry a default; REPLICATE_API_TOKEN carries no fallback.

const API = "https://api.replicate.com/v1";

export const DEFAULT_TRYON_MODEL = "cuuupid/idm-vton";
const DEFAULT_TEXT_IMAGE_MODEL = "black-forest-labs/flux-schnell";

export function replicateConnected(env) {
  return Boolean(String(env.REPLICATE_API_TOKEN || "").trim());
}

function modelSlug(value, fallback) {
  const model = String(value || fallback).trim() || fallback;
  if (!/^[\w.-]+\/[\w.-]+$/.test(model)) {
    throw failed(`replicate_bad_model_${model}`);
  }
  return model;
}

function failed(detail) {
  const err = new Error(String(detail));
  err.code = "provider_failed";
  return err;
}

function firstImageUrl(prediction) {
  const out = prediction?.output;
  const first = Array.isArray(out) ? out[0] : out;
  return typeof first === "string" && /^https:\/\//.test(first) ? first : null;
}

// One prediction run: created with Prefer: wait so the finished prediction
// usually comes back in the same response; a bounded poll (5 reads, 2s apart)
// covers the long tail instead of ever hanging. A failed or canceled
// prediction throws provider_failed — the caller charges nothing.
async function runPrediction(env, model, input) {
  const res = await fetch(`${API}/models/${model}/predictions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.REPLICATE_API_TOKEN}`,
      "content-type": "application/json",
      prefer: "wait=55",
    },
    body: JSON.stringify({ input }),
  });
  let prediction = await res.json().catch(() => null);
  if (!res.ok || !prediction || typeof prediction.id !== "string") {
    throw failed(prediction?.detail || prediction?.title || `replicate_${res.status}`);
  }
  for (let i = 0; i < 5 && (prediction.status === "starting" || prediction.status === "processing"); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const poll = await fetch(`${API}/predictions/${prediction.id}`, {
      headers: { authorization: `Bearer ${env.REPLICATE_API_TOKEN}` },
    });
    prediction = (await poll.json().catch(() => null)) || prediction;
    if (prediction.status === "failed" || prediction.status === "canceled") break;
  }
  if (prediction.status !== "succeeded") {
    throw failed(String(prediction.error || `replicate_${prediction.status || "failed"}`));
  }
  return prediction;
}

// One virtual try-on edit: the person photo (data URI) and the garment — a
// reference photo (data URI) when the visitor uploaded one, otherwise a flat
// garment sketch generated from their description. Returns the finished image
// URL plus the prediction id the job row records (provider_job_id).
export async function createImageEdit(env, { image, reference, prompt }) {
  let garment = reference || null;
  if (!garment && prompt) {
    garment = await sketchGarment(env, prompt);
  }
  if (!image || !garment) throw failed("invalid_image_input");

  const prediction = await runPrediction(env, modelSlug(env.REPLICATE_IMAGE_MODEL, DEFAULT_TRYON_MODEL), {
    human_img: image,
    garm_img: garment,
  });
  const outputUrl = firstImageUrl(prediction);
  if (!outputUrl) throw failed("replicate_no_output");
  return { outputUrl, predictionId: prediction.id };
}

async function sketchGarment(env, promptText) {
  // The route's prompt reads "Dress the person in the photo in: <garment>.
  // Keep ..."; take the garment words out for the sketch prompt.
  const match = /^Dress the person in the photo in: (.+?)\.(?: Keep|$)/s.exec(promptText);
  const garment = (match ? match[1] : promptText).trim().slice(0, 300) || "the described outfit";
  const prediction = await runPrediction(
    env,
    modelSlug(env.REPLICATE_TEXT_IMAGE_MODEL, DEFAULT_TEXT_IMAGE_MODEL),
    {
      prompt: `Flat-lay product photograph of ${garment} on a plain light background, the garment alone, no person, no model, studio lighting`,
      aspect_ratio: "3:4",
    },
  );
  const url = firstImageUrl(prediction);
  if (!url) throw failed("replicate_no_garment_output");
  return url;
}
