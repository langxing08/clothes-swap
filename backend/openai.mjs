// The one outbound call the product makes: OpenAI's image edits endpoint
// (gpt-image-1), which the backend contract names as the generation engine.

export async function generateSwap(env, { personBytes, personType, garmentBytes, garmentType, prompt, size }) {
  const form = new FormData();
  form.append("model", "gpt-image-1");
  form.append("prompt", prompt);
  form.append("size", size);
  form.append("quality", "medium");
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
    let detail = "";
    try {
      const body = await response.json();
      detail = body?.error?.message ?? "";
    } catch {
      detail = "";
    }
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
  return { bytes };
}
