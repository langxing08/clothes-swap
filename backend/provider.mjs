// The one outbound call the product makes, behind a provider switch.
// GENERATE_PROVIDER = "openai" (default: gpt-image-1 edits, input_fidelity high)
//                   | "fal"    (an FLUX.2 image-edit service the owner points
//                               FAL_BASE_URL at, e.g. fal.ai's queue API).
// Switching provider is env vars only — no vendor lock-in, and the endpoint
// host itself stays configuration, never code. A fal run without FAL_API_KEY
// or FAL_BASE_URL falls back to the OpenAI path and says so in a note.
// The free tier always asks for the lowest quality tier of the active provider
// (OpenAI quality "low"; fal's cheapest model flux-2-flash); paid packs get
// "medium" / the higher fal model.

const FAL_FREE_MODEL = "fal-ai/flux-2/flash/edit";
const FAL_PAID_MODEL = "fal-ai/flux-2/edit";

function dataUri(bytes, type) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${type || "image/png"};base64,${btoa(binary)}`;
}

async function readErrorDetail(response) {
  try {
    const body = await response.json();
    return body?.error?.message ?? "";
  } catch {
    return "";
  }
}

/** OpenAI images/edits (gpt-image-1). Unchanged behaviour; quality is now chosen by tier. */
async function openaiSwap(env, { personBytes, personType, garmentBytes, garmentType, prompt, size, quality }) {
  const form = new FormData();
  form.append("model", "gpt-image-1");
  form.append("prompt", prompt);
  form.append("size", size || "1024x1024");
  form.append("quality", quality === "low" || quality === "high" ? quality : "medium");
  form.append("input_fidelity", "high");
  form.append("image", new Blob([personBytes], { type: personType || "image/png" }), "person.png");
  if (garmentBytes) form.append("image[]", new Blob([garmentBytes], { type: garmentType || "image/png" }), "garment.png");
  let response;
  try {
    response = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` },
      body: form,
    });
  } catch (error) {
    return { error: true, detail: `image service unreachable: ${error?.message ?? error}` };
  }
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    return { error: true, detail: detail || `image service answered ${response.status}` };
  }
  let data;
  try {
    data = await response.json();
  } catch {
    return { error: true, detail: "image service sent a malformed answer" };
  }
  const b64 = data?.data?.[0]?.b64_json;
  if (!b64) return { error: true, detail: "image service sent no image" };
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  return { bytes, contentType: "image/png" };
}

/** FLUX.2 edit via the configured endpoint: JSON in, a hosted result image out, bytes fetched here. */
async function falSwap(env, { personBytes, personType, garmentBytes, garmentType, prompt, paid }) {
  const base = String(env.FAL_BASE_URL || "").replace(/\/+$/, "");
  if (!base) return { error: true, detail: "provider endpoint not configured (FAL_BASE_URL missing)" };
  const model = paid ? FAL_PAID_MODEL : FAL_FREE_MODEL;
  const body = { prompt, image_url: dataUri(personBytes, personType) };
  if (garmentBytes) body.image2_url = dataUri(garmentBytes, garmentType);
  let response;
  try {
    response = await fetch(`${base}/${model}`, {
      method: "POST",
      headers: {
        authorization: `Key ${env.FAL_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    return { error: true, detail: `image service unreachable: ${error?.message ?? error}` };
  }
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    return { error: true, detail: detail || `image service answered ${response.status}` };
  }
  let data;
  try {
    data = await response.json();
  } catch {
    return { error: true, detail: "image service sent a malformed answer" };
  }
  const url = data?.images?.[0]?.url;
  if (!url) return { error: true, detail: "image service sent no image" };
  let imageResponse;
  try {
    imageResponse = await fetch(url);
  } catch (error) {
    return { error: true, detail: `image service unreachable: ${error?.message ?? error}` };
  }
  if (!imageResponse.ok) {
    return { error: true, detail: `image service answered ${imageResponse.status} for the result` };
  }
  const type = String(imageResponse.headers.get("content-type") || "");
  return {
    bytes: new Uint8Array(await imageResponse.arrayBuffer()),
    contentType: type.startsWith("image/") ? type : "image/png",
  };
}

export async function generateSwap(env, args) {
  const { personBytes, personType, garmentBytes, garmentType, prompt, size } = args;
  const quality = args.quality === "low" || args.quality === "high" ? args.quality : "medium";
  const paid = Boolean(args.paid);
  const provider = env.GENERATE_PROVIDER === "fal" ? "fal" : "openai";
  if (provider === "fal" && env.FAL_API_KEY && env.FAL_BASE_URL) {
    return falSwap(env, { personBytes, personType, garmentBytes, garmentType, prompt, paid });
  }
  const out = await openaiSwap(env, { personBytes, personType, garmentBytes, garmentType, prompt, size, quality });
  if (provider === "fal" && !out.error) {
    out.note = "Configured provider not fully connected (FAL_API_KEY / FAL_BASE_URL); generated with OpenAI instead.";
  }
  return out;
}
