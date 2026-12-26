// The cloud generate path's provider client — api.openai.com, the image
// service the approved backend contract names for this operation. The owner's
// key (OPENAI_API_KEY) is a Worker secret: without it the metered route
// answers 503 api_key_missing and shows its not-connected state, never a
// fallback to another service (the owner has decided no paid API is connected
// until the business case is validated, so no key sits on the Workers yet).
// OPENAI_IMAGE_MODEL pins the image model; OPENAI_API_KEY carries no fallback.

const API = "https://api.openai.com/v1";

export const DEFAULT_MODEL = "gpt-image-1";

export function openaiConnected(env) {
  return Boolean(String(env.OPENAI_API_KEY || "").trim());
}

function modelName(env) {
  return String(env.OPENAI_IMAGE_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
}

function dataUriToFile(uri, name) {
  const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(uri);
  if (!m) return null;
  const bytes = Uint8Array.from(atob(m[2].replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  return new File([bytes], name, { type: m[1] });
}

// POST /v1/images/edits — synchronous: the finished image comes back in the
// same response (data[0].b64_json), so the caller records the job row already
// succeeded and no polling provider call exists. The image is requested as a
// compressed JPEG so it fits the job row's result_url column (D1 bound
// parameters stay well under a megabyte at this size).
export async function createImageEdit(env, { image, reference, prompt }) {
  const form = new FormData();
  const person = dataUriToFile(image, "person.png");
  const garment = reference ? dataUriToFile(reference, "garment.png") : null;
  if (!person || (reference && !garment)) {
    const err = new Error("invalid_image_data_uri");
    err.code = "provider_failed";
    throw err;
  }
  form.append("model", modelName(env));
  form.append("image[]", person);
  if (garment) form.append("image[]", garment);
  form.append("prompt", prompt);
  form.append("size", "1024x1024");
  form.append("output_format", "jpeg");
  form.append("output_compression", "80");
  const res = await fetch(`${API}/images/edits`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: form,
  });
  const data = await res.json().catch(() => null);
  const b64 = data?.data?.[0]?.b64_json;
  if (!res.ok || typeof b64 !== "string" || !b64) {
    const err = new Error(String(data?.error?.message || `openai_${res.status}`));
    err.code = "provider_failed";
    throw err;
  }
  return b64;
}
