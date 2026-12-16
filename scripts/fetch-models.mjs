// Postbuild: the two runtime assets the on-device swap needs go into dist/,
// never into the source (public/ is source; a 16 MB model may not live there).
// The page fetches them from /models/. A file already present with the right
// sha256 is kept, so repeat builds stay quick; anything else is re-fetched
// and verified, so a silently changed model can never ship.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// The on-device person segmenter (MediaPipe Selfie Multiclass 256x256,
// float32), pinned by sha256: the page must always get exactly this model.
// MediaPipe's GCS model bucket (storage.googleapis.com/mediapipe-models) is
// gone; the same file now lives on the LiteRT org on Hugging Face, with a
// mirror as fallback. Every download is checked against MODEL_SHA256, so a
// changed or truncated file can never ship.
const MODEL_URLS = [
  "https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass/resolve/main/selfie_multiclass_256x256.tflite",
  "https://huggingface.co/yolain/MediaPipe-ImageSegmenter-Selfie-Multiclass/resolve/main/selfie_multiclass_256x256.tflite",
];
const MODEL_SHA256 = "c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0";
const MODEL_NAME = "selfie_multiclass_256x256.tflite";

// The tasks-vision wasm runtime, copied from the installed package and pinned
// by sha256 as well, so an unexpected package upgrade cannot ship silently.
const WASM_SRC = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const WASM_SHA256 = {
  "vision_wasm_internal.js": "9440cf0cc0cea21800e31581ec32aeedcc5fbf9df4509796bbc7d3f99e52ab9c",
  "vision_wasm_internal.wasm": "f82a8e6c05e08a44cc9f9e7ec5f845935bcbb1b1500ebe8c2f4812fb4e2917dc",
  "vision_wasm_nosimd_internal.js": "abe9b6fbeaf86fcb53a5edce3926c82ccb0619e18fed4d9d9ce561ee7f55e054",
  "vision_wasm_nosimd_internal.wasm": "38b61feab2fd7934e05cbe9f68baa308978a5e3b7f85c1913bb8ae89b8ef8b97",
};

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const modelsDir = join(root, "dist", "models");
const visionDir = join(modelsDir, "vision");
mkdirSync(visionDir, { recursive: true });

// 1. The model: download unless dist (or the .cache warm copy) already holds
// the pinned bytes. Throws on a wrong hash, so the build stops rather than
// shipping a model the engine was not written against.
const modelPath = join(modelsDir, MODEL_NAME);
const cachePath = join(root, ".cache", MODEL_NAME);
if (existsSync(modelPath) && sha256(readFileSync(modelPath)) === MODEL_SHA256) {
  console.log("fetch-models: model already pinned in dist/models");
} else if (existsSync(cachePath) && sha256(readFileSync(cachePath)) === MODEL_SHA256) {
  copyFileSync(cachePath, modelPath);
  console.log("fetch-models: model copied from .cache (sha256 verified)");
} else {
  let bytes = null;
  let lastErr = "no source reachable";
  for (const url of MODEL_URLS) {
    try {
      const res = await fetch(url);
      if (!res.ok) { lastErr = `${res.status} from ${url}`; continue; }
      const buf = Buffer.from(await res.arrayBuffer());
      if (sha256(buf) !== MODEL_SHA256) { lastErr = `sha256 mismatch at ${url}`; continue; }
      bytes = buf;
      break;
    } catch (e) { lastErr = `${e.message} at ${url}`; }
  }
  if (!bytes) throw new Error(`fetch-models: model download failed (${lastErr})`);
  if (sha256(bytes) !== MODEL_SHA256) throw new Error(`fetch-models: model sha256 != pinned ${MODEL_SHA256}`);
  writeFileSync(modelPath, bytes);
  writeFileSync(cachePath, bytes);
  console.log(`fetch-models: model written (${bytes.length} bytes, sha256 verified)`);
}

// 2. The wasm runtime: copy from the installed tasks-vision, hash-checked.
for (const [name, want] of Object.entries(WASM_SHA256)) {
  const src = readFileSync(join(WASM_SRC, name));
  const got = sha256(src);
  if (got !== want) throw new Error(`fetch-models: ${name} sha256 ${got} != pinned ${want}`);
  copyFileSync(join(WASM_SRC, name), join(visionDir, name));
}
console.log("fetch-models: wasm runtime pinned in dist/models/vision");
