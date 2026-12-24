// The cloud lane's generation client (backend contract): the plan's chosen
// provider is OpenAI (api.openai.com). LLM_API_KEY is the owner's key; while
// it is not added the metered route answers 503 api_key_missing (backend
// contract be-6), never a fallback. OPENAI_IMAGE_MODEL pins the image model.

const API = "https://api.openai.com/v1";

export const DEFAULT_MODEL = "gpt-image-1";

function headers(env) {
  return { authorization: `Bearer ${String(env.LLM_API_KEY || "").trim()}` };
}

export function openaiConnected(env) {
  return Boolean(String(env.LLM_API_KEY || "").trim());
}

export function imageModel(env) {
  return String(env.OPENAI_IMAGE_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
}

// POST /v1/images/edits — synchronous: the finished image comes back in one
// call (b64_json), so the job is recorded as succeeded at once and the
// client downloads the stored result. The person photo goes in first and the
// optional garment photo second (image[]); the prompt carries the garment
// description or the preset label.
export async function createPrediction(env, input) {
  const form = new FormData();
  form.append("model", imageModel(env));
  form.append(
    "prompt",
    String(
      input.prompt ||
        "Replace the person's outfit with the garment shown in the second image. Keep the person's face, pose and background unchanged."
    ).slice(0, 1200)
  );
  const images = [input.image, input.garment].filter(
    (v) => typeof v === "string" && v.startsWith("data:")
  );
  for (const uri of images) {
    const comma = uri.indexOf(",");
    const meta = uri.slice(5, comma).split(";");
    const mime = meta[0] || "image/png";
    const bytes = Uint8Array.from(atob(uri.slice(comma + 1)), (c) => c.charCodeAt(0));
    form.append("image[]", new Blob([bytes], { type: mime }), "photo.png");
  }
  const res = await fetch(`${API}/images/edits`, {
    method: "POST",
    headers: headers(env),
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.error) {
    const err = new Error(String(data?.error?.message || `openai_${res.status}`));
    err.code = "provider_failed";
    throw err;
  }
  const item = Array.isArray(data.data) ? data.data[0] : null;
  const out = item?.b64_json
    ? `data:image/png;base64,${item.b64_json}`
    : typeof item?.url === "string" && /^https:\/\//.test(item.url)
      ? item.url
      : null;
  if (!out) {
    const err = new Error("openai_no_output");
    err.code = "provider_failed";
    throw err;
  }
  return { id: `img_${Date.now().toString(36)}`, status: "succeeded", output: [out] };
}

// The edits call is synchronous, so there is nothing to poll: any job row
// still "processing" (a legacy row) resolves as failed and is refunded by the
// caller.
export async function getPrediction() {
  return { id: "unknown", status: "failed", output: null, error: "no_polling" };
}

// The stored result is one image URL or data URI.
export function firstOutputUrl(prediction) {
  const ok = (v) => typeof v === "string" && (/^https:\/\//.test(v) || /^data:image\//.test(v));
  const out = prediction?.output;
  if (ok(out)) return out;
  if (Array.isArray(out)) {
    for (const item of out) if (ok(item)) return item;
  }
  return null;
}
