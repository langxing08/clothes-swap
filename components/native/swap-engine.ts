// The free lane's engine. It runs entirely on the visitor's device: the photo
// is decoded, the outfit area is found with an on-device segmentation model
// (MediaPipe selfie multiclass, downloaded once and kept in Cache Storage),
// and the chosen outfit's fabric is painted into the garment region, lit by
// the photo's own shading. Nothing uploads. If the model cannot load, a
// deterministic estimate path still completes the job (mode: "estimate").
// Labels and words live in the component; this file computes.

export type FabricTexture = "plain" | "denim" | "knit" | "leather" | "linen";

export type Fabric = {
  rgb: [number, number, number];
  sheen: number;
  texture: FabricTexture;
};

export type OutfitSpec = {
  name: string;
  top: Fabric | null;
  bottom: Fabric | null;
  /** Fraction of the garment region's height where the top garment ends. */
  splitY: number;
  /** Pull the fabric down over bare legs (dresses, skirts, long coats). */
  extendToLegs: boolean;
  /** Where the extended hem ends, as a fraction of the person's height. */
  hemY: number;
  /** Paint a shirt strip down the chest (suits, open jackets). */
  shirtBand: boolean;
};

export type SwapProgress = (stage: number, frac: number) => void;

export type SwapOutcome = {
  url: string;
  width: number;
  height: number;
  mode: "model" | "estimate";
};

export type SwapStages = { model: number; segment: number; tailor: number; finish: number };

const STAGE_MODEL = 1;
const STAGE_SEGMENT = 2;
const STAGE_TAILOR = 3;
const STAGE_FINISH = 4;

const WORK_MAX = 1024;
const MODEL_FILE = "selfie_multiclass_256x256.tflite";
const CACHE_NAME = "cs-ondevice-model-v1";

export class SwapError extends Error {}

/* ---------- outfit definitions ---------- */

const rgbOf = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const fabric = (hex: string, sheen = 0.18, texture: FabricTexture = "plain"): Fabric => ({
  rgb: rgbOf(hex),
  sheen,
  texture,
});

export type PresetKey = "grey-tshirt" | "black-hoodie" | "light-jumper" | "dark-jacket";
export const PRESET_KEYS: PresetKey[] = ["grey-tshirt", "black-hoodie", "light-jumper", "dark-jacket"];

export const PRESET_OUTFITS: Record<string, { label: string; spec: OutfitSpec }> = {
  "grey-tshirt": {
    label: "Grey t-shirt and jeans",
    spec: {
      name: "Grey t-shirt and jeans",
      top: fabric("#979b9e", 0.06, "plain"),
      bottom: fabric("#31405a", 0.1, "denim"),
      splitY: 0.42,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: false,
    },
  },
  "black-hoodie": {
    label: "Black hoodie and jeans",
    spec: {
      name: "Black hoodie and jeans",
      top: fabric("#232228", 0.05, "knit"),
      bottom: fabric("#31405a", 0.1, "denim"),
      splitY: 0.5,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: false,
    },
  },
  "light-jumper": {
    label: "Light knit jumper and jeans",
    spec: {
      name: "Light knit jumper and jeans",
      top: fabric("#e8e2d4", 0.05, "knit"),
      bottom: fabric("#31405a", 0.1, "denim"),
      splitY: 0.5,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: false,
    },
  },
  "dark-jacket": {
    label: "Dark jacket and dark jeans",
    spec: {
      name: "Dark jacket and dark jeans",
      top: fabric("#2b2e33", 0.28, "plain"),
      bottom: fabric("#23252a", 0.1, "denim"),
      splitY: 0.5,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: false,
    },
  },
  leather: {
    label: "Black leather jacket and jeans",
    spec: {
      name: "Black leather jacket and jeans",
      top: fabric("#232228", 0.5, "leather"),
      bottom: fabric("#31405a", 0.1, "denim"),
      splitY: 0.5,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: false,
    },
  },
  dress: {
    label: "White summer dress",
    spec: {
      name: "White summer dress",
      top: fabric("#f2ede2", 0.14, "linen"),
      bottom: null,
      splitY: 0.5,
      extendToLegs: true,
      hemY: 0.66,
      shirtBand: false,
    },
  },
  suit: {
    label: "Grey business suit",
    spec: {
      name: "Grey business suit",
      top: fabric("#8e9296", 0.22, "plain"),
      bottom: fabric("#6e7276", 0.16, "plain"),
      splitY: 0.48,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: true,
    },
  },
  trench: {
    label: "Beige trench coat",
    spec: {
      name: "Beige trench coat",
      top: fabric("#d6c9ae", 0.14, "linen"),
      bottom: null,
      splitY: 0.5,
      extendToLegs: true,
      hemY: 0.82,
      shirtBand: true,
    },
  },
  tshirt: {
    label: "White T-shirt and jeans",
    spec: {
      name: "White T-shirt and jeans",
      top: fabric("#f0efe9", 0.06, "plain"),
      bottom: fabric("#31405a", 0.1, "denim"),
      splitY: 0.42,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: false,
    },
  },
  hoodie: {
    label: "Grey hoodie and jeans",
    spec: {
      name: "Grey hoodie and jeans",
      top: fabric("#9a9da1", 0.05, "knit"),
      bottom: fabric("#31405a", 0.1, "denim"),
      splitY: 0.5,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: false,
    },
  },
  blazer: {
    label: "Navy blazer and trousers",
    spec: {
      name: "Navy blazer and trousers",
      top: fabric("#2c3a55", 0.24, "plain"),
      bottom: fabric("#3a3a40", 0.14, "plain"),
      splitY: 0.48,
      extendToLegs: false,
      hemY: 0.65,
      shirtBand: true,
    },
  },
  lbd: {
    label: "Little black dress",
    spec: {
      name: "Little black dress",
      top: fabric("#1d1d20", 0.2, "plain"),
      bottom: null,
      splitY: 0.5,
      extendToLegs: true,
      hemY: 0.58,
      shirtBand: false,
    },
  },
};

/* ---------- description parsing ---------- */

const COLOR_WORDS: Record<string, string> = {
  black: "#232228",
  charcoal: "#3a3a40",
  white: "#f2efe6",
  ivory: "#efe9dc",
  cream: "#eee4cf",
  beige: "#d6c9ae",
  tan: "#b99a72",
  brown: "#6e4c36",
  grey: "#8e9296",
  gray: "#8e9296",
  silver: "#b9bcbe",
  navy: "#2c3a55",
  blue: "#3c5a86",
  teal: "#3a6e6a",
  green: "#41694e",
  olive: "#6e6e44",
  mint: "#9ec6b2",
  yellow: "#d4b34c",
  gold: "#c9a23c",
  orange: "#c26e38",
  rust: "#a5522f",
  red: "#a63a3a",
  crimson: "#8e2531",
  burgundy: "#6e2634",
  maroon: "#6e2634",
  pink: "#d9a6b4",
  rose: "#c98497",
  purple: "#5e4a78",
  lavender: "#b3a6cf",
  denim: "#3c4f6e",
  khaki: "#9a8f6e",
};

const FABRIC_WORDS: Array<[RegExp, number, FabricTexture]> = [
  [/leather/, 0.5, "leather"],
  [/denim/, 0.12, "denim"],
  [/satin|silk/, 0.4, "plain"],
  [/velvet/, 0.3, "plain"],
  [/linen/, 0.15, "linen"],
  [/knit|wool|cashmere|fleece/, 0.1, "knit"],
  [/cotton|chambray|poplin/, 0.15, "plain"],
];

const clampByte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

function shift(rgb: [number, number, number], amount: number): [number, number, number] {
  return amount === 0
    ? rgb
    : amount > 0
      ? rgb.map((c) => clampByte(c + (255 - c) * amount)) as [number, number, number]
      : rgb.map((c) => clampByte(c * (1 + amount))) as [number, number, number];
}

function hashTone(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  const tones = ["#7a7d76", "#5f6e66", "#8a6e5f", "#6e6a7a", "#7a6e56"];
  return tones[h % tones.length];
}

/** Turn a written look ("light grey long dress") into an outfit spec. */
export function outfitFromDescription(text: string): OutfitSpec {
  const words = text.toLowerCase();
  const has = (re: RegExp): boolean => re.test(words);

  let colorHex: string | null = null;
  for (const [word, hex] of Object.entries(COLOR_WORDS)) {
    if (new RegExp(`\\b${word}\\b`).test(words)) {
      colorHex = hex;
      break;
    }
  }
  let lighten = 0;
  if (/\b(light|pale|pastel|soft|bright)\b/.test(words)) lighten += 0.22;
  if (/\b(dark|deep|rich|mid)\b/.test(words)) lighten -= 0.22;

  const long = /\b(long|maxi|floor|ankle|full-length)\b/.test(words);
  const midi = /\b(midi)\b/.test(words);
  const isDress = /\bdress|gown\b/.test(words);
  const isSkirt = /\bskirt\b/.test(words);
  const isSuit = /\bsuit\b/.test(words);
  const isBottom = /\b(jeans|trousers|pants|leggings|shorts)\b/.test(words) || (/denim/.test(words) && !isDress && !isSuit);
  const isTopOnly = /\b(shirt|blouse|tee|t-shirt|top|hoodie|sweater|jumper|cardigan|jacket|coat|blazer|parka)\b/.test(words) && !isSuit;

  let sheen = 0.18;
  let texture: FabricTexture = "plain";
  for (const [re, s, t] of FABRIC_WORDS) {
    if (re.test(words)) {
      sheen = s;
      texture = t;
      break;
    }
  }

  const baseHex = colorHex ?? hashTone(text);
  const topRgb = shift(rgbOf(baseHex), lighten);
  const top: Fabric = { rgb: topRgb, sheen, texture };

  let spec: OutfitSpec;
  if (isDress) {
    spec = {
      name: text.trim().slice(0, 60),
      top,
      bottom: null,
      splitY: 0.5,
      extendToLegs: true,
      hemY: long ? 0.88 : midi ? 0.74 : 0.64,
      shirtBand: false,
    };
  } else if (isSkirt) {
    spec = {
      name: text.trim().slice(0, 60),
      top: null,
      bottom: { ...top },
      splitY: 0.5,
      extendToLegs: true,
      hemY: 0.52,
      shirtBand: false,
    };
  } else if (isSuit) {
    spec = {
      name: text.trim().slice(0, 60),
      top,
      bottom: { rgb: shift(topRgb, -0.18), sheen, texture },
      splitY: 0.48,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: true,
    };
  } else if (isBottom) {
    spec = {
      name: text.trim().slice(0, 60),
      top: null,
      bottom: top,
      splitY: 0.5,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: false,
    };
  } else {
    // A colour or fabric with no garment word: recolour what is worn.
    spec = {
      name: text.trim().slice(0, 60),
      top,
      bottom: isTopOnly ? null : { ...top },
      splitY: 0.5,
      extendToLegs: false,
      hemY: 0.62,
      shirtBand: false,
    };
  }
  return spec;
}

/* ---------- reference garment palette ---------- */

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rr = r / 255;
  const gg = g / 255;
  const bb = b / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rr) h = ((gg - bb) / d + (gg < bb ? 6 : 0)) / 6;
  else if (max === gg) h = ((bb - rr) / d + 2) / 6;
  else h = ((rr - gg) / d + 4) / 6;
  return [h, s, l];
}

/** Average colour of the reference garment photo, as a fabric. */
export function extractReferenceFabric(source: CanvasImageSource): Fabric {
  const size = 48;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return fabric("#7a7d76");
  ctx.drawImage(source, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  const buckets = new Map<number, { r: number; g: number; b: number; s: number; n: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 200) continue;
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    if (l > 0.96 || l < 0.06) continue; // background-ish
    const key = Math.floor(h * 12) * 4 + Math.floor(l * 3);
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, s: 0, n: 0 };
    const weight = 0.15 + s + (1 - Math.abs(l - 0.5)) * 0.5;
    bucket.r += data[i] * weight;
    bucket.g += data[i + 1] * weight;
    bucket.b += data[i + 2] * weight;
    bucket.s += s * weight;
    bucket.n += weight;
    buckets.set(key, bucket);
  }
  let best: { r: number; g: number; b: number; s: number; n: number } | null = null;
  for (const bucket of buckets.values()) if (!best || bucket.n > best.n) best = bucket;
  if (!best || best.n < 4) return fabric("#7a7d76");
  return {
    rgb: [clampByte(best.r / best.n), clampByte(best.g / best.n), clampByte(best.b / best.n)],
    sheen: Math.min(0.45, 0.1 + (best.s / best.n) * 0.6),
    texture: "plain",
  };
}

/* ---------- segmentation ---------- */

type CatMask = { w: number; h: number; data: Uint8Array };

async function loadModelBytes(base: string, onFrac: (f: number) => void): Promise<Uint8Array> {
  const url = `${base}${MODEL_FILE}`;
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return new Uint8Array((await hit.arrayBuffer()) as ArrayBuffer);
    } catch {
      /* cache unavailable — fall through to the network */
    }
  }
  const resp = await fetch(url);
  if (!resp.ok) throw new SwapError(`model fetch ${resp.status}`);
  const reader = resp.body?.getReader();
  if (!reader) return new Uint8Array((await resp.arrayBuffer()) as ArrayBuffer);
  const total = Number(resp.headers.get("content-length") ?? 0);
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const step = await reader.read();
    if (step.done) break;
    chunks.push(step.value);
    loaded += step.value.length;
    if (total > 0) onFrac(Math.min(1, loaded / total));
  }
  const bytes = new Uint8Array(loaded);
  let off = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, off);
    off += chunk.length;
  }
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(
        url,
        new Response(bytes.slice().buffer, { headers: { "content-type": "application/octet-stream" } }),
      );
    } catch {
      /* private mode — the HTTP cache still helps */
    }
  }
  return bytes;
}

async function segmentWithModel(bytes: Uint8Array, modelBase: string, source: ImageBitmap): Promise<CatMask> {
  const vision = await import("@mediapipe/tasks-vision");
  const fileset = await vision.FilesetResolver.forVisionTasks(`${modelBase}vision`);
  const segmenter = await vision.ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: bytes },
    runningMode: "IMAGE",
    outputCategoryMask: true,
    outputConfidenceMasks: false,
  });
  const result = segmenter.segment(source);
  const mask = result.categoryMask;
  if (!mask) {
    result.close();
    segmenter.close();
    throw new Error("no_category_mask");
  }
  const out: CatMask = { w: mask.width, h: mask.height, data: new Uint8Array(mask.getAsUint8Array()) };
  result.close();
  segmenter.close();
  return out;
}

/** Deterministic fallback: skin rule + a central garment column, at 256 wide. */
function estimateMask(work: HTMLCanvasElement): CatMask {
  const w = 256;
  const h = Math.max(64, Math.round((work.height / work.width) * 256));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const out = new Uint8Array(w * h);
  if (!ctx) return { w, h, data: out };
  ctx.drawImage(work, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const personCols: number[] = [];
  for (let y = 0; y < h; y += 1) {
    let minx = w;
    let maxx = -1;
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const skin = r > 95 && g > 40 && b > 20 && max - min > 15 && Math.abs(r - g) > 15 && r > g && r > b;
      const yf = y / h;
      let cat = 0;
      if (skin && yf > 0.12) cat = 2;
      const inColumn = x > w * 0.3 && x < w * 0.7;
      if (!skin && inColumn && yf > 0.28 && yf < 0.95 && max - min < 60) cat = 4;
      if (yf < 0.3 && max < 90) cat = 1; // dark hair
      out[y * w + x] = cat;
      if (cat === 4 || cat === 2) {
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
      }
    }
    personCols.push(minx <= maxx ? (minx + maxx) / 2 : w / 2);
  }
  return { w, h, data: out };
}

/* ---------- the compositor ---------- */

type Region = { top: number; bottom: number; left: number; right: number };

function clothesStats(mask: CatMask): {
  region: Region;
  waist: number;
  rowSpans: Array<[number, number]>;
  underCloth: Uint8Array;
} {
  const { w, h, data } = mask;
  let top = h;
  let bottom = -1;
  let left = w;
  let right = -1;
  const rowSpans: Array<[number, number]> = new Array(h);
  for (let y = 0; y < h; y += 1) {
    let minx = w;
    let maxx = -1;
    for (let x = 0; x < w; x += 1) {
      if (data[y * w + x] === 4) {
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
    rowSpans[y] = [minx, maxx];
    if (minx <= maxx) {
      if (minx < left) left = minx;
      if (maxx > right) right = maxx;
    }
  }
  if (bottom < 0) {
    top = Math.round(h * 0.3);
    bottom = Math.round(h * 0.85);
    left = Math.round(w * 0.3);
    right = Math.round(w * 0.7);
  }
  const waist = Math.round(top + (bottom - top) * 0.5);
  const waistSpan = rowSpans[Math.max(0, Math.min(h - 1, waist))];
  const underCloth = new Uint8Array(w);
  if (waistSpan[0] <= waistSpan[1]) {
    for (let x = waistSpan[0]; x <= waistSpan[1]; x += 1) underCloth[x] = 1;
  }
  return { region: { top, bottom, left, right }, waist, rowSpans, underCloth };
}

function personTop(mask: CatMask): number {
  const { w, h, data } = mask;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (data[y * w + x] !== 0) return y;
  return 0;
}

function personBottom(mask: CatMask): number {
  const { w, h, data } = mask;
  for (let y = h - 1; y >= 0; y -= 1) for (let x = 0; x < w; x += 1) if (data[y * w + x] !== 0) return y;
  return h - 1;
}

/** Binary indicator sampled bilinearly from the category mask. */
function sampleIndicator(mask: CatMask, fx: number, fy: number, cat: number): number {
  const { w, h, data } = mask;
  const x = Math.max(0, Math.min(w - 1.001, fx));
  const y = Math.max(0, Math.min(h - 1.001, fy));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const dx = x - x0;
  const dy = y - y0;
  const at = (xx: number, yy: number): number => (data[yy * w + xx] === cat ? 1 : 0);
  const a = at(x0, y0);
  const b = at(Math.min(w - 1, x0 + 1), y0);
  const c = at(x0, Math.min(h - 1, y0 + 1));
  const d = at(Math.min(w - 1, x0 + 1), Math.min(h - 1, y0 + 1));
  return a * (1 - dx) * (1 - dy) + b * dx * (1 - dy) + c * (1 - dx) * dy + d * dx * dy;
}

function paintTexture(t: FabricTexture, x: number, y: number, noise: number): number {
  switch (t) {
    case "denim":
      return (x + y) % 6 < 2 ? -0.09 : 0;
    case "knit":
      return noise > 0.5 ? 0.05 : -0.05;
    case "linen":
      return y % 4 < 1 ? -0.05 : 0;
    case "leather":
      return noise > 0.86 ? 0.06 : 0;
    default:
      return 0;
  }
}

async function composite(
  work: HTMLCanvasElement,
  mask: CatMask,
  outfit: OutfitSpec,
  onProgress: SwapProgress,
  adjust: { scale: number; posY: number; opacity: number; blend: number },
): Promise<void> {
  const W = work.width;
  const H = work.height;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new SwapError("canvas unavailable");

  // Blurred copy for the fabric's shading, so folds survive the recolour.
  const blurCanvas = document.createElement("canvas");
  blurCanvas.width = W;
  blurCanvas.height = H;
  const blurCtx = blurCanvas.getContext("2d", { willReadFrequently: true });
  if (!blurCtx) throw new SwapError("canvas unavailable");
  blurCtx.filter = "blur(3px)";
  blurCtx.drawImage(work, 0, 0);
  blurCtx.filter = "none";
  const grey = blurCtx.getImageData(0, 0, W, H).data;

  const base = ctx.getImageData(0, 0, W, H);
  const out = base.data;

  const stats = clothesStats(mask);
  const pTop = personTop(mask);
  const pBottom = personBottom(mask);
  const torsoH = Math.max(1, stats.region.bottom - stats.region.top);
  const torsoW = Math.max(1, stats.region.right - stats.region.left);
  const hemM = pTop + (pBottom - pTop) * outfit.hemY;

  // Garment placement knobs (spec inputs cssize / csposy / csop / csblend):
  // size scales the garment box about its centre, posY shifts it vertically
  // (percent of frame height), opacity fades the new fabric, blend keeps a
  // share of the person's own fabric tone. Defaults reproduce the plain
  // recolour exactly.
  const adjScale = Math.max(0.6, Math.min(1.5, adjust.scale));
  const adjDy = Math.round((adjust.posY / 100) * H);
  const boxCx = (stats.region.left + stats.region.right) / 2;
  const boxCy = (stats.region.top + stats.region.bottom) / 2 + adjDy;
  const bx0 = boxCx - (torsoW * adjScale) / 2;
  const bx1 = boxCx + (torsoW * adjScale) / 2;
  const by0 = boxCy - (torsoH * adjScale) / 2;
  const by1 = boxCy + (torsoH * adjScale) / 2;
  const mix = Math.max(0, Math.min(1, adjust.blend));

  // Luminance normalisation inside the garment region (a sparse sample).
  const lums: number[] = [];
  for (let y = stats.region.top; y <= stats.region.bottom; y += 3) {
    for (let x = stats.region.left; x <= stats.region.right; x += 3) {
      if (mask.data[Math.round((y * mask.h) / H) * mask.w + Math.round((x * mask.w) / W)] === 4) {
        const i = (y * W + x) * 4;
        lums.push(0.2126 * grey[i] + 0.7152 * grey[i + 1] + 0.0722 * grey[i + 2]);
      }
    }
  }
  lums.sort((a, b) => a - b);
  const lo = lums.length ? lums[Math.floor(lums.length * 0.15)] : 40;
  const hi = lums.length ? lums[Math.floor(lums.length * 0.85)] : 210;
  const span = Math.max(24, hi - lo);

  const shirt: Fabric = { rgb: [244, 242, 236], sheen: 0.2, texture: "plain" };
  const chestSpan = stats.rowSpans[Math.max(0, Math.min(mask.h - 1, stats.region.top + Math.round(torsoH * 0.3)))];
  const chestCx = (chestSpan[0] + chestSpan[1]) / 2;
  const chestW = Math.max(2, (chestSpan[1] - chestSpan[0]) * 0.055);
  const shirtTopM = stats.region.top + torsoH * 0.08;

  let noiseState = 12345;
  const noise = (): number => {
    noiseState = (noiseState * 1103515245 + 12345) & 0x7fffffff;
    return noiseState / 0x7fffffff;
  };

  for (let y = 0; y < H; y += 1) {
    const my = (y / H) * mask.h;
    const rowY = Math.min(mask.h - 1, Math.max(0, Math.round(my)));
    const relative = (rowY - stats.region.top) / torsoH;
    for (let x = 0; x < W; x += 1) {
      const mx = (x / W) * mask.w;
      const colX = Math.min(mask.w - 1, Math.max(0, Math.round(mx)));
      const clothesA = sampleIndicator(mask, mx, my, 4);
      let alpha = 0;
      let fab: Fabric | null = null;
      if (clothesA > 0.02 && x >= bx0 && x <= bx1 && y >= by0 && y <= by1) {
        alpha = clothesA * adjust.opacity;
        const belowWaist = rowY > stats.waist;
        if (outfit.shirtBand && !belowWaist && relative > 0.08 && Math.abs(mx - chestCx) < chestW) {
          fab = shirt;
        } else if (!belowWaist) {
          fab = outfit.top;
        } else {
          fab = outfit.bottom ?? (outfit.extendToLegs ? outfit.top : outfit.bottom ?? outfit.top);
        }
      } else if (outfit.extendToLegs && rowY > stats.waist && rowY < hemM + adjDy && y <= by1) {
        const skinA = sampleIndicator(mask, mx, my, 2);
        const taper = 1 - 0.22 * ((rowY - stats.waist) / Math.max(1, hemM - stats.waist));
        const halfW = ((stats.rowSpans[Math.max(0, Math.min(mask.h - 1, stats.waist))][1] -
          stats.rowSpans[Math.max(0, Math.min(mask.h - 1, stats.waist))][0]) /
          2) *
          taper;
        const waistCx = (stats.rowSpans[Math.max(0, Math.min(mask.h - 1, stats.waist))][0] +
          stats.rowSpans[Math.max(0, Math.min(mask.h - 1, stats.waist))][1]) / 2;
        if (skinA > 0.02 && Math.abs(colX - waistCx) < halfW && stats.underCloth[colX] === 1) {
          alpha = skinA;
          fab = outfit.top;
        }
      }
      if (!fab || alpha <= 0.02) continue;

      const i = (y * W + x) * 4;
      const lum = 0.2126 * grey[i] + 0.7152 * grey[i + 1] + 0.0722 * grey[i + 2];
      const t = Math.max(0, Math.min(1, (lum - lo) / span));
      const tex = paintTexture(fab.texture, x, y, noise());
      const shade = 0.58 + 0.42 * t + tex;
      const sheenAdd = 255 * fab.sheen * Math.pow(t, 3);
      let pr = clampByte(fab.rgb[0] * shade + sheenAdd);
      let pg = clampByte(fab.rgb[1] * shade + sheenAdd);
      let pb = clampByte(fab.rgb[2] * shade + sheenAdd);
      if (mix > 0) {
        const origR = out[i];
        const origG = out[i + 1];
        const origB = out[i + 2];
        pr = pr * (1 - mix) + origR * mix;
        pg = pg * (1 - mix) + origG * mix;
        pb = pb * (1 - mix) + origB * mix;
      }
      const keep = 1 - alpha;
      out[i] = clampByte(out[i] * keep + pr * alpha);
      out[i + 1] = clampByte(out[i + 1] * keep + pg * alpha);
      out[i + 2] = clampByte(out[i + 2] * keep + pb * alpha);
    }
    if (y % 128 === 0) onProgress(STAGE_TAILOR, 0.1 + 0.8 * (y / H));
  }
  ctx.putImageData(base, 0, 0);
  onProgress(STAGE_TAILOR, 1);
}

/* ---------- free-tier output guard ---------- */

// The owner's funnel decision (2026-12-20): the free lane's result is capped
// to a 720px longest side and carries a canvas watermark. This engine is the
// free lane only — the paid cloud lane never runs it — so paid HD stays
// full-size and clean.
const FREE_MAX = 720;
const WATERMARK_TEXT = "swaptryon.com · free preview";

function drawWatermark(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const size = Math.max(11, Math.round(Math.min(w, h) * 0.032));
  const tile = size * 14;
  const half = Math.ceil(Math.hypot(w, h) / 2);
  ctx.save();
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.globalAlpha = 0.15;
  ctx.translate(w / 2, h / 2);
  ctx.rotate((-30 * Math.PI) / 180);
  for (let y = -half; y <= half; y += tile) {
    for (let x = -half; x <= half; x += tile * 3) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
      ctx.fillText(WATERMARK_TEXT, x + 1, y + 1);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(WATERMARK_TEXT, x, y);
    }
  }
  ctx.restore();
}

/* ---------- entry point ---------- */

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new SwapError("encode failed"))),
      "image/png",
    );
  });
}

export async function runDeviceSwap(options: {
  bitmap: ImageBitmap;
  outfit: OutfitSpec;
  modelBase: string;
  onProgress: SwapProgress;
  garmentScale?: number;
  garmentPosY?: number;
  garmentOpacity?: number;
  garmentBlend?: number;
}): Promise<SwapOutcome> {
  const { bitmap, outfit, modelBase, onProgress } = options;
  const garment = {
    scale: options.garmentScale ?? 1,
    posY: options.garmentPosY ?? 0,
    opacity: options.garmentOpacity ?? 1,
    blend: options.garmentBlend ?? 0.3,
  };
  const scale = Math.min(1, WORK_MAX / Math.max(bitmap.width, bitmap.height));
  const W = Math.max(2, Math.round(bitmap.width * scale));
  const H = Math.max(2, Math.round(bitmap.height * scale));

  const work = document.createElement("canvas");
  work.width = W;
  work.height = H;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new SwapError("canvas unavailable");
  onProgress(0, 0.3);
  ctx.drawImage(bitmap, 0, 0, W, H);
  onProgress(0, 1);

  let mask: CatMask;
  let mode: "model" | "estimate" = "model";
  try {
    onProgress(STAGE_MODEL, 0.05);
    const bytes = await loadModelBytes(modelBase, (f) => onProgress(STAGE_MODEL, 0.05 + 0.9 * f));
    onProgress(STAGE_MODEL, 1);
    onProgress(STAGE_SEGMENT, 0.2);
    mask = await segmentWithModel(bytes, modelBase, bitmap);
    onProgress(STAGE_SEGMENT, 1);
  } catch {
    mode = "estimate";
    onProgress(STAGE_SEGMENT, 0.4);
    mask = estimateMask(work);
    onProgress(STAGE_SEGMENT, 1);
  }

  await composite(work, mask, outfit, onProgress, garment);

  onProgress(STAGE_FINISH, 0.2);
  // Free-tier output: cap to a 720px longest side, then watermark (see the
  // guard note above). The work canvas keeps its resolution for the mask
  // maths; only what the visitor gets is capped.
  const outScale = Math.min(1, FREE_MAX / Math.max(W, H));
  const outW = Math.max(2, Math.round(W * outScale));
  const outH = Math.max(2, Math.round(H * outScale));
  const out = document.createElement("canvas");
  out.width = outW;
  out.height = outH;
  const outCtx = out.getContext("2d");
  if (!outCtx) throw new SwapError("canvas unavailable");
  outCtx.drawImage(work, 0, 0, outW, outH);
  drawWatermark(out);
  const blob = await toBlob(out);
  onProgress(STAGE_FINISH, 1);
  return { url: URL.createObjectURL(blob), width: outW, height: outH, mode };
}
