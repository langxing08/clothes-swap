// The paid cloud swap lane's provider client — api.replicate.com, the image
// service the approved backend contract names for this operation. The owner's
// key (REPLICATE_API_TOKEN) is a Worker secret: without it the metered route
// answers 503 replicate_not_connected and shows its not-connected state,
// never a fallback to another service (the owner has decided no paid API is
// connected until the business case is validated, so no key sits on the
// Workers yet). REPLICATE_IMAGE_MODEL pins the model (default
// cuuupid/idm-vton); the token carries no fallback.

const API = "https://api.replicate.com/v1";

export const DEFAULT_MODEL = "cuuupid/idm-vton";

export function replicateConnected(env) {
  return Boolean(String(env.REPLICATE_API_TOKEN || "").trim());
}

function modelName(env) {
  return String(env.REPLICATE_IMAGE_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
}

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function failProvider(message) {
  const err = new Error(message);
  err.code = "provider_failed";
  throw err;
}

// POST /v1/models/{model}/predictions with Prefer: wait — the prediction is
// created and, when it finishes inside the wait window, the finished image
// comes back in the same response; a slower run is polled on the prediction's
// own get URL (bounded) so the caller records the job row already succeeded
// and no unbounded wait exists. The image is fetched from the provider's
// output URL and returned as base64 (the job row's result_url stores a
// data:image URI, so the caller prefixes the media type).
export async function createImageEdit(env, { image, reference, prompt }) {
  const input = {
    human_img: image, // the person photo as a data URI
    garm_img: reference || undefined, // the garment photo, when one exists
    garment_des: prompt, // preset/description text; empty intent when a garment image carries it
  };
  const res = await fetch(`${API}/models/${modelName(env)}/predictions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.REPLICATE_API_TOKEN}`,
      "content-type": "application/json",
      prefer: "wait",
    },
    body: JSON.stringify({ input }),
  });
  let data = await res.json().catch(() => null);
  if (!res.ok || !data) await failProvider(String(data?.detail || `replicate_${res.status}`));

  // Bounded poll when the wait window elapsed with the prediction still running.
  const deadline = Date.now() + 55_000;
  while (data.status === "processing" || data.status === "starting") {
    if (Date.now() > deadline) await failProvider("replicate_timeout");
    await new Promise((r) => setTimeout(r, 2000));
    const poll = await fetch(data.urls?.get || `${API}/predictions/${data.id}`, {
      headers: { authorization: `Bearer ${env.REPLICATE_API_TOKEN}` },
    });
    data = await poll.json().catch(() => null);
    if (!poll.ok || !data) await failProvider(`replicate_${poll.status}`);
  }
  if (data.status !== "succeeded") await failProvider(`replicate_${data.status}`);

  const output = Array.isArray(data.output) ? data.output[data.output.length - 1] : data.output;
  if (typeof output !== "string" || !/^https?:\/\//.test(output)) {
    await failProvider("replicate_bad_output");
  }
  const img = await fetch(output);
  if (!img.ok) await failProvider(`replicate_fetch_${img.status}`);
  return bytesToBase64(new Uint8Array(await img.arrayBuffer()));
}
