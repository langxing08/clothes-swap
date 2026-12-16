// The Replicate client for the paid cloud lane — the one operation that
// leaves the site. A signed-in buyer's photos go to Replicate as data URIs,
// the prediction id and result URL are stored in D1 (swap_jobs), and the job
// row (and the buyer's access to the result) expires 7 days after creation.
// REPLICATE_API_TOKEN is the owner's key: without it the metered route
// answers 503 replicate_not_connected (backend contract be-6), never a
// fallback. REPLICATE_MODEL pins the try-on model ("owner/name"); the Worker
// calls that model's latest version unless REPLICATE_MODEL_VERSION pins one.

const API = "https://api.replicate.com/v1";

export const DEFAULT_MODEL = "cuuupid/cat-vton";

function headers(env) {
  return {
    authorization: `Bearer ${env.REPLICATE_API_TOKEN}`,
    "content-type": "application/json",
  };
}

export function replicateConnected(env) {
  return Boolean(String(env.REPLICATE_API_TOKEN || "").trim());
}

function modelTarget(env) {
  const model = String(env.REPLICATE_MODEL || DEFAULT_MODEL).replace(/^\/+|\/+$/g, "");
  const version = String(env.REPLICATE_MODEL_VERSION || "").trim();
  return { model, version };
}

// POST /v1/models/{owner}/{name}/predictions — asynchronous: the prediction id
// comes back at once and the job is polled (GET /api/swap/jobs/:id).
export async function createPrediction(env, input) {
  const { model, version } = modelTarget(env);
  const path = version ? `${API}/predictions` : `${API}/models/${model}/predictions`;
  const body = version ? { version, input } : { input };
  const res = await fetch(path, { method: "POST", headers: headers(env), body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.id) {
    const err = new Error(String(data?.detail || data?.title || `replicate_${res.status}`));
    err.code = "provider_failed";
    throw err;
  }
  return data; // { id, status, ... }
}

export async function getPrediction(env, predictionId) {
  const res = await fetch(`${API}/predictions/${encodeURIComponent(predictionId)}`, { headers: headers(env) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const err = new Error(`replicate_${res.status}`);
    err.code = "provider_failed";
    throw err;
  }
  return data; // { id, status: starting|processing|succeeded|failed|canceled, output, error }
}

// CatVTON-style models answer with one output image URL (sometimes a list).
export function firstOutputUrl(prediction) {
  const out = prediction?.output;
  if (typeof out === "string" && /^https:\/\//.test(out)) return out;
  if (Array.isArray(out)) {
    for (const item of out) if (typeof item === "string" && /^https:\/\//.test(item)) return item;
  }
  return null;
}
