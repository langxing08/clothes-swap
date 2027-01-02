"use client";

// The clothes swap tool, exactly the plan's first screen: one photo input (the
// visitor's own, or the built-in sample photo until they add theirs), the
// outfit group (preset / reference garment / description), one primary button,
// progress and the result in the same frame. The free lane runs entirely on
// the visitor's device (swap-engine, nothing uploads); the cloud lane runs
// only when the visitor's plan allows it — there is no lane selector. Paywall
// cards take the pricing contract's entry offer as a prop, never a typed
// price.

import { useEffect, useRef, useState } from "react";
import { Dropzone, PrimaryAction, ToolFrame, inline } from "../Layout";
import { track } from "../../lib/shipsite-events";
import type { UiStrings } from "../../lib/ui-strings";
import {
  PRESET_OUTFITS,
  extractReferenceFabric,
  outfitFromDescription,
  runDeviceSwap,
  type OutfitSpec,
} from "./swap-engine";

type Phase = "empty" | "working" | "done" | "error";
type Source = "preset" | "reference" | "description";

const SAMPLE_PHOTO = "/examples/sample-person.jpg";
const REF_SAMPLE = "/examples/ref-outfit.jpg";
const MODEL_BASE = "/models/";
const MAX_UPLOAD = 15 * 1024 * 1024;
const MIME_OK = new Set(["image/jpeg", "image/png", "image/webp"]);
// Stage names the swap_failed event reports (ui-strings "stages", same order).
const STAGE_NAMES = ["start", "model", "segment", "tailor", "finish"];
// Words this fix adds for its own tool states (page copy, titles and SEO
// lines are untouched): what the visitor reads once a photo file is chosen,
// and what pressing the sample photo itself does.
const PHOTO_SELECTED_LINE = "Photo selected — press Swap outfit below.";
const SAMPLE_RUN_LABEL = "Try the swap on this sample photo";
function fill(pattern: string, vars: Record<string, string>): string {
  return Object.keys(vars).reduce((acc, key) => acc.split(`{${key}}`).join(vars[key]), pattern);
}

class SwapFailure extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// A cloud photo travels as a data URI (backend contract: no R2, no multipart).
async function blobToDataUri(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${blob.type || "image/jpeg"};base64,${btoa(binary)}`;
}

// iPhone photos carry an EXIF rotation: decode with it applied, so the swap
// runs on the upright photo the visitor meant. An engine that rejects the
// option falls back to the plain decode instead of failing the swap.
async function decodeImageFile(source: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(source, { imageOrientation: "from-image" });
  } catch {
    return createImageBitmap(source);
  }
}

// The provider takes a minute or two: poll the caller's own job until it
// succeeds, fails, or the wait runs out.
async function pollCloudJob(
  jobId: string,
  onProgress: (stage: number, frac: number) => void,
  failMessage: string,
  stageCount: number,
): Promise<string> {
  const deadline = Date.now() + 180000;
  let step = 32;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    let res: Response;
    try {
      res = await fetch(`/api/swap/jobs/${encodeURIComponent(jobId)}`);
    } catch {
      continue;
    }
    const data = (await res.json().catch(() => null)) as { status?: string; result_url?: string } | null;
    if (!res.ok || !data) continue;
    step = Math.min(95, step + 9);
    const frac = (step - 32) / 63;
    const stage = Math.max(1, Math.min(stageCount - 1, 1 + Math.floor(frac * (stageCount - 2))));
    onProgress(stage, frac);
    if (data.status === "succeeded" && typeof data.result_url === "string" && data.result_url) {
      return data.result_url;
    }
    if (data.status === "failed") throw new SwapFailure("cloud_failed", failMessage);
  }
  throw new SwapFailure("cloud_failed", failMessage);
}

// The paid funnel's first_paid_use fires once per page load, on the first
// paid cloud swap that actually completes.
let firstPaidLogged = false;

// Telemetry is best-effort: an analytics call that throws must never flip a
// finished swap into the error state or leave an uncaught console error
// behind it.
function safeTrack(...args: Parameters<typeof track>): void {
  try {
    track(...args);
  } catch {
    /* measurement must never break the swap flow */
  }
}

export function SwapTool({ strings: s }: { strings: UiStrings }) {
  const [personFile, setPersonFile] = useState<File | null>(null);
  const [personUrl, setPersonUrl] = useState<string>(SAMPLE_PHOTO);
  const [usingSample, setUsingSample] = useState(true);
  const [source, setSource] = useState<Source>("preset");
  const [sourceTouched, setSourceTouched] = useState(false);
  // The outfit choices (preset / garment source / description) stay off the
  // first screen: they render again only once a first result exists, so the
  // first step is one photo and one press (inspection: 13 sessions, 3
  // uploads, 2 completed swaps).
  const [outfitOpen, setOutfitOpen] = useState(false);
  const [preset, setPreset] = useState("dress");
  const [refFile, setRefFile] = useState<File | null>(null);
  const [refUrl, setRefUrl] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [keepFile, setKeepFile] = useState(true);
  const [phase, setPhase] = useState<Phase>("empty");
  const [stage, setStage] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [usedCloud, setUsedCloud] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [errorCode, setErrorCode] = useState("error");
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultDims, setResultDims] = useState<string | null>(null);
  const [caption, setCaption] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [refDragOver, setRefDragOver] = useState(false);
  // Visible hover/focus feedback for the sample-photo button: a native
  // button already gets the global focus outline, and these two flags add
  // the same accent ring on hover so the picture reads as pressable.
  const [sampleHover, setSampleHover] = useState(false);
  const [sampleFocus, setSampleFocus] = useState(false);
  // Which picker button could not reach its file input (pre-hydration or
  // unmounted): the field shows a friendly inline note instead of silence.
  const [pickerNote, setPickerNote] = useState<"person" | "reference" | null>(null);
  const [cloud, setCloud] = useState<{ allowed: boolean; remaining: number | null }>({
    allowed: false,
    remaining: null,
  });

  const startedAtRef = useRef(0);
  // True while a swap is in flight: a second press must not race the first.
  const runningRef = useRef(false);
  const deviceMsRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const personInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const descRef = useRef<HTMLTextAreaElement | null>(null);
  const personUrlRef = useRef<string | null>(null);
  const refUrlRef = useRef<string | null>(null);
  const resultUrlRef = useRef<string | null>(null);
  const gateDoneRef = useRef(false);
  const [gate, setGate] = useState<"signin" | "soon" | null>(null);

  // The lane follows the plan: the Worker says what this visitor's plan
  // allows (refreshed on focus), and the tool never asks which lane to run.
  const loadPlan = async () => {
    try {
      const res = await fetch("/api/pay/plan", { headers: { accept: "application/json" } });
      if (!res.ok) return;
      const data = (await res.json()) as { cloud?: { allowed?: boolean; remaining?: number | null } };
      if (data?.cloud) {
        setCloud({
          allowed: Boolean(data.cloud.allowed),
          remaining: typeof data.cloud.remaining === "number" ? data.cloud.remaining : null,
        });
      }
    } catch {
      /* the free lane works without the plan endpoint */
    }
  };

  // The soft download gate. On the first download of a session, ask the
  // Worker whether Google sign-in is connected. Connected and signed out → a
  // gentle sheet asks once, and "Download anyway with watermark" always
  // finishes the download — nobody is ever blocked. Sign-in not connected
  // (or the check unreachable) → the download fires at once and one quiet
  // line explains accounts are on the way. The button itself is never
  // disabled.
  const fireDownload = () => {
    const href = resultUrlRef.current ?? resultUrl;
    if (!href) return;
    const link = document.createElement("a");
    link.href = href;
    link.download = "clothes-swap.png";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const downloadAnyway = () => {
    gateDoneRef.current = true;
    setGate(null);
    fireDownload();
  };

  const handleDownloadGate = async () => {
    try {
      const res = await fetch("/api/auth/config", { headers: { accept: "application/json" } });
      const data = (await res.json().catch(() => null)) as { sign_in_ready?: boolean } | null;
      if (data?.sign_in_ready) {
        const me = await fetch("/api/auth/me", { headers: { accept: "application/json" } });
        if (me.ok) {
          gateDoneRef.current = true;
          fireDownload();
          return;
        }
        setGate("signin");
        return;
      }
    } catch {
      /* trouble reaching the auth check never stands between a visitor and their download */
    }
    gateDoneRef.current = true;
    fireDownload();
    setGate("soon");
  };

  useEffect(() => {
    loadPlan();
    const refresh = () => loadPlan();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  // The fields are uncontrolled: a value a visitor (or a browser form
  // restore) put there before React attached survives hydration. Adopt the
  // DOM's values once so the labels and the readiness derive from what the
  // fields really hold, and no later render can wipe a filled field (P26).
  useEffect(() => {
    const domDesc = descRef.current?.value ?? "";
    if (domDesc !== description) setDescription(domDesc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
  }, []);

  const activeSource: Source = description.trim() ? "description" : refFile ? "reference" : "preset";
  const active: Source = sourceTouched ? source : activeSource;
  useEffect(() => {
    if (!sourceTouched) setSource(activeSource);
  }, [activeSource, sourceTouched]);

  const missing: "description" | "reference" | null =
    active === "description" && !description.trim()
      ? "description"
      : active === "reference" && !refFile
        ? "reference"
        : null;
  const ready = Boolean(personFile || usingSample) && missing === null;
  const working = phase === "working";
  const state: "idle" | "working" | "success" | "error" = working ? "working" : phase === "done" ? "success" : phase === "error" ? "error" : "idle";
  const laneNow: "device" | "cloud" = cloud.allowed && (cloud.remaining === null || cloud.remaining > 0) ? "cloud" : "device";
  const stageWord = s.tool.stages[Math.min(stage, s.tool.stages.length - 1)];
  // A full staged sentence under the spinner, so the wait reads as work in
  // motion, not a frozen page. The bare stage word stays as the fallback.
  const stageSentence =
    stage === 0
      ? usedCloud
        ? s.tool.workingStartCloud
        : s.tool.workingStart
      : (s.tool.stageSentences[Math.min(stage, s.tool.stages.length - 1)] ?? stageWord);

  const checkFile = (file: File): "file_too_large" | "unsupported_format" | null => {
    if (file.size > MAX_UPLOAD) return "file_too_large";
    if (!MIME_OK.has(file.type)) return "unsupported_format";
    return null;
  };

  const showFileError = (code: "file_too_large" | "unsupported_format") => {
    setErrorCode(code);
    setErrorDetail(code === "file_too_large" ? s.tool.errorTooLarge : s.tool.errorFileType);
    setPhase("error");
    safeTrack("tool_job", { next: "photo", outcome: "failure", lane: "device" });
  };

  const clearResult = () => {
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }
    setResultUrl(null);
    setResultDims(null);
    setCaption(null);
    setRemaining(null);
    setPhase("empty");
  };

  // "Swap again" is not a re-run: it puts the tool back the way a first
  // visit finds it — the sample photo, the preset source on the default
  // preset, no garment upload, no description — and clears the result.
  const swapAgain = () => {
    safeTrack("tool_job", {
      next: "reset",
      outcome: phase === "done" ? "success" : "failure",
      lane: usedCloud ? "cloud" : "device",
      ms: startedAtRef.current ? Date.now() - startedAtRef.current : 0,
    });
    if (personUrlRef.current && !personUrlRef.current.startsWith("/examples/")) {
      URL.revokeObjectURL(personUrlRef.current);
    }
    personUrlRef.current = null;
    setPersonFile(null);
    setPersonUrl(SAMPLE_PHOTO);
    setUsingSample(true);
    if (refUrlRef.current) URL.revokeObjectURL(refUrlRef.current);
    refUrlRef.current = null;
    setRefFile(null);
    setRefUrl(null);
    if (descRef.current) descRef.current.value = "";
    setDescription("");
    setSource("preset");
    setSourceTouched(false);
    setPreset("dress");
    // Back to the way a first visit finds the tool: the outfit choices hide
    // again until the next result, so the first step stays one photo and
    // one press.
    setOutfitOpen(false);
    clearResult();
  };

  const onPersonPicked = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const problem = checkFile(file);
    if (problem) {
      showFileError(problem);
      return;
    }
    if (personUrlRef.current && !personUrlRef.current.startsWith("/examples/")) {
      URL.revokeObjectURL(personUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    personUrlRef.current = url;
    setPersonFile(file);
    setPersonUrl(url);
    setUsingSample(false);
    clearResult();
  };

  const useSample = () => {
    if (personUrlRef.current && !personUrlRef.current.startsWith("/examples/")) {
      URL.revokeObjectURL(personUrlRef.current);
    }
    personUrlRef.current = null;
    setPersonFile(null);
    setPersonUrl(SAMPLE_PHOTO);
    setUsingSample(true);
    clearResult();
  };

  const pickRef = (file: File | null | undefined) => {
    if (!file) return;
    const problem = checkFile(file);
    if (problem) {
      showFileError(problem);
      return;
    }
    if (refUrlRef.current) URL.revokeObjectURL(refUrlRef.current);
    const url = URL.createObjectURL(file);
    refUrlRef.current = url;
    setRefFile(file);
    setRefUrl(url);
    setSource("reference");
    setSourceTouched(true);
    if (phase === "error") {
      setPhase("empty");
      setErrorDetail(null);
    }
  };

  const onRefPicked = (files: FileList | null) => pickRef(files?.[0]);

  // The visible picker buttons open the real file input through its ref —
  // never a nested label-only trigger, which dies if the input has not
  // attached. A null ref (pre-hydration or unmounted) shows a friendly
  // inline note instead of a silent dead click; drag-and-drop keeps working.
  const openPersonPicker = () => {
    const input = personInputRef.current;
    if (input && typeof input.click === "function") {
      input.click();
      setPickerNote(null);
      return;
    }
    setPickerNote("person");
  };

  const openRefPicker = () => {
    const input = refInputRef.current;
    if (input && typeof input.click === "function") {
      input.click();
      setPickerNote(null);
      return;
    }
    setPickerNote("reference");
  };

  // One tap loads the site's sample garment into the reference field and
  // switches the outfit source to it — the garment twin of "Use the sample
  // photo". A failed fetch leaves the field exactly as it was.
  const loadRefSample = () => {
    void (async () => {
      try {
        const res = await fetch(REF_SAMPLE);
        if (!res.ok) return;
        pickRef(new File([await res.blob()], "sample-garment.jpg", { type: "image/jpeg" }));
      } catch {
        /* nothing to report — the visitor can still choose their own file */
      }
    })();
  };

  // Staged progress only: named sentences, never a fake percentage. The
  // engine reports a stage index; the fraction it also passes is ignored.
  const onProgress = (st: number, _frac: number) => {
    setStage(Math.min(st, s.tool.stages.length - 1));
  };

  // The person photo comes from what the run was given: an instant sample
  // run passes null (the built-in sample photo), any other run passes the
  // chosen file as it stood at press time.
  const decodePerson = async (person: File | null = personFile): Promise<ImageBitmap> => {
    try {
      const source = person
        ? person
        : await (async () => {
            const res = await fetch(SAMPLE_PHOTO);
            if (!res.ok) throw new Error("sample fetch failed");
            return await res.blob();
          })();
      const bitmap = await decodeImageFile(source);
      // A photo with no readable dimensions would only crash the canvas
      // maths later; fail here with the friendly decode message instead.
      if (!bitmap.width || !bitmap.height) {
        bitmap.close();
        throw new Error("empty bitmap");
      }
      return bitmap;
    } catch {
      throw new SwapFailure("decode_failed", s.tool.errorDecode);
    }
  };

  const pickPreset = (key: string): OutfitSpec => {
    const entry = (PRESET_OUTFITS as Record<string, OutfitSpec | { spec: OutfitSpec }>)[key];
    if (!entry) throw new SwapFailure("device_failed", s.tool.errorModel);
    return "spec" in entry ? entry.spec : entry;
  };

  const buildOutfit = async (
    activeNow: Source,
    descNow: string,
    presetNow: string,
    refNow: File | null = refFile,
  ): Promise<OutfitSpec> => {
    if (activeNow === "description") return outfitFromDescription(descNow);
    if (activeNow === "reference" && refNow) {
      try {
        const refBitmap = await decodeImageFile(refNow);
        const fab = extractReferenceFabric(refBitmap);
        refBitmap.close();
        return {
          name: s.tool.referenceName,
          top: fab,
          bottom: fab,
          splitY: 0.5,
          extendToLegs: false,
          hemY: 0.62,
          shirtBand: false,
        };
      } catch {
        throw new SwapFailure("decode_failed", s.tool.errorDecode);
      }
    }
    return pickPreset(presetNow);
  };

  const captionFor = (activeNow: Source, descNow: string, presetNow: string): string => {
    const outfit = s.tool.presets[presetNow as keyof typeof s.tool.presets] ?? presetNow;
    const base = activeNow === "preset"
      ? fill(s.tool.captionPreset, { outfit })
      : activeNow === "description"
        ? fill(s.tool.captionDescription, { description: descNow })
        : s.tool.captionReference;
    return usingSample ? `${base} ${s.tool.captionSampleSuffix}` : base;
  };

  // An instant sample run (the first screen's primary CTA) passes the
  // sample garment file it fetched: the press then walks exactly this path
  // on the built-in sample photo — swap-engine or the cloud job, never a
  // second flow. Every other caller runs on what the fields hold.
  const run = async (instantRefFile?: File) => {
    // One swap at a time: a second press while the first is still in flight
    // used to race it and could revoke the blob URL the result pane was
    // showing, leaving a broken result image behind.
    if (working || runningRef.current) return;
    const instant = instantRefFile instanceof File;
    const personNow = instant ? null : personFile;
    const refNow = instant ? instantRefFile : refFile;
    // Trust the live DOM at press time: a fill that bypasses React (an
    // automated sample runner, a browser form restore) must still run on
    // what the fields actually hold. A visitor typing reaches both, so
    // for them the DOM and the state are the same value. An instant run
    // carries its own garment, so the fields are not consulted.
    const descNow = instant ? "" : (descRef.current?.value ?? description).trim();
    // The preset lives in React state (chips are buttons, not a select), so
    // the chip a sample runner or visitor pressed last is what runs.
    const presetNow = preset;
    const activeNow: Source = instant
      ? "reference"
      : sourceTouched
        ? source
        : descNow
          ? "description"
          : refNow
            ? "reference"
            : "preset";
    const missingOutfit =
      activeNow === "description" ? !descNow : activeNow === "reference" ? !refNow : false;
    if (missingOutfit) {
      const el = activeNow === "description" ? descRef.current : refInputRef.current;
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus({ preventScroll: true });
      return;
    }
    const lane = laneNow;
    setPhase("working");
    setStage(0);
    setElapsed(0);
    setUsedCloud(lane === "cloud");
    // Processing shows the progress frame, not the previous run's picture;
    // the old blob URL is only revoked once the new result replaces it.
    setResultUrl(null);
    setResultDims(null);
    setCaption(null);
    setErrorCode("error");
    setErrorDetail(null);
    runningRef.current = true;
    startedAtRef.current = Date.now();
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(
      () => setElapsed(Math.round((Date.now() - startedAtRef.current) / 1000)),
      1000,
    );
    try {
      let url: string;
      let dims: string | null = null;
      let left: number | null = null;
      if (lane === "cloud") {
        const personBlob = personNow ?? (await (await fetch(SAMPLE_PHOTO)).blob());
        const personUri = await blobToDataUri(personBlob);
        const referenceUri = activeNow === "reference" && refNow ? await blobToDataUri(refNow) : null;
        const started = await fetch("/api/swap/cloud", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            person_photo: personUri,
            outfit_source: activeNow,
            ...(referenceUri ? { reference_garment: referenceUri } : {}),
            ...(activeNow === "description" ? { outfit_description: descNow } : {}),
            ...(activeNow === "preset" ? { preset: presetNow } : {}),
          }),
        });
        const startedData = (await started.json().catch(() => null)) as { job_id?: string; credits_remaining?: number } | null;
        if (started.status === 401) throw new SwapFailure("cloud_signin", s.tool.errorCloudSignin);
        if (started.status === 429) throw new SwapFailure("cloud_credits", s.tool.errorCloudCredits);
        if (started.status === 503) throw new SwapFailure("cloud_key", s.tool.errorCloudKey);
        if (!started.ok || !startedData?.job_id) throw new SwapFailure("cloud_failed", s.tool.errorCloudFailed);
        left = typeof startedData.credits_remaining === "number" ? startedData.credits_remaining : null;
        onProgress(0, 1);
        url = await pollCloudJob(startedData.job_id, onProgress, s.tool.errorCloudFailed, s.tool.stages.length);
        if (!firstPaidLogged) {
          firstPaidLogged = true;
          safeTrack("first_paid_use", { moment: "cloud_swap" });
        }
      } else {
        const bitmap = await decodePerson(personNow);
        try {
          const outfit = await buildOutfit(activeNow, descNow, presetNow, refNow);
          const outcome = await runDeviceSwap({ bitmap, outfit, modelBase: MODEL_BASE, onProgress });
          url = outcome.url;
          dims = `${outcome.width}×${outcome.height}`;
        } finally {
          // Release the decoded photo even when the swap fails, so a failed
          // run cannot starve the next one of memory.
          bitmap.close();
        }
        deviceMsRef.current = Date.now() - startedAtRef.current;
      }
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = url.startsWith("blob:") ? url : null;
      setResultUrl(url);
      setResultDims(dims);
      setCaption(captionFor(activeNow, descNow, presetNow));
      setRemaining(left);
      if (left !== null) setCloud((c) => ({ ...c, remaining: left }));
      setPhase("done");
      // The first result just rendered: from here on the outfit choices
      // (source, presets, description) are part of the tool again.
      setOutfitOpen(true);
      safeTrack("tool_job", { lane, source: activeNow, ms: Date.now() - startedAtRef.current, outcome: "success" });
      loadPlan();
    } catch (err) {
      const failure = err instanceof SwapFailure ? err : null;
      setErrorCode(failure ? failure.code : "device_failed");
      // Show the true reason: a known failure carries its own message; an
      // unexpected one gets the honest generic (device) or cloud line rather
      // than the model note, which was only true for model-load failures.
      setErrorDetail(
        failure
          ? failure.message
          : usedCloud
            ? s.tool.errorCloudFailed
            : s.tool.errorGeneric,
      );
      setPhase("error");
      safeTrack("tool_job", { lane, source: activeNow, ms: Date.now() - startedAtRef.current, outcome: "failure" });
      safeTrack("swap_failed", {
        lane,
        error_kind: failure?.code ?? (usedCloud ? "cloud_failed" : "device_failed"),
        stage: STAGE_NAMES[Math.min(stage, STAGE_NAMES.length - 1)],
      });
    } finally {
      runningRef.current = false;
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
  };

  // The first screen's primary CTA: one press runs the built-in sample
  // photo and the built-in sample garment through the existing swap (this
  // file's own run → swap-engine / cloud job path — no second flow). The
  // button is never disabled: on any readable input the press starts a
  // swap, and if the sample garment cannot be fetched it still runs the
  // default preset on the sample photo. The click goes through the
  // existing tracking helper.
  const runSampleNow = () => {
    if (working || runningRef.current) return;
    safeTrack("tool_job", { next: "sample_instant", lane: laneNow });
    void (async () => {
      let file: File | null = null;
      try {
        const res = await fetch(REF_SAMPLE);
        if (res.ok) file = new File([await res.blob()], "sample-garment.jpg", { type: "image/jpeg" });
      } catch {
        file = null;
      }
      // The CTA promises the sample photo: a photo the visitor had loaded
      // sits this run out (the same reset "Use the sample photo" uses).
      useSample();
      if (file) {
        pickRef(file);
        void run(file);
      } else {
        void run();
      }
    })();
  };

  // The sample photo is a real button now, so keyboard activation (Enter or
  // Space) comes from the element itself — no separate key handler to lose.
  // Pressing it runs the swap the primary button already drives, on the
  // built-in sample photo, through this file's own run() path: the same
  // pipeline an uploaded photo takes (swap-engine on device, the cloud job
  // when the plan allows), never a second flow. Only the sample presses; a
  // visitor's own photo stays a plain picture.
  const runSampleSwap = () => {
    if (!usingSample || working || runningRef.current) return;
    void run();
  };

  const startOver = () => {
    safeTrack("tool_job", {
      next: "another",
      outcome: phase === "done" ? "success" : "failure",
      lane: usedCloud ? "cloud" : "device",
      ms: startedAtRef.current ? Date.now() - startedAtRef.current : 0,
    });
    clearResult();
  };

  const presetChip = (key: keyof typeof s.tool.presets) => (
    <button
      aria-pressed={preset === key}
      className={`cs-preset${preset === key ? " cs-preset-on" : ""}`}
      data-tool-value={key}
      key={key}
      type="button"
      onClick={() => setPreset(key)}
    >
      {s.tool.presets[key]}
    </button>
  );

  // The 12-30 design's left column: the person and the garment as two small
  // thumbnails above the fields, reusing the loaded photo and sample paths.
  const thumbStrip = (
    <div className="cs-thumb-strip">
      <figure className="cs-thumb">
        <img alt={s.tool.photoFieldLabel} className="cs-thumb-img" src={personUrl} />
        <figcaption className="cs-thumb-label">{s.tool.photoFieldLabel}</figcaption>
      </figure>
      <figure className="cs-thumb">
        <img alt={s.tool.referenceFieldLabel} className="cs-thumb-img" src={refUrl ?? REF_SAMPLE} />
        <figcaption className="cs-thumb-label">{s.tool.referenceFieldLabel}</figcaption>
      </figure>
    </div>
  );

  // The first screen: one primary press above the upload choices (the
  // inspection's fix for 13 sessions / 3 uploads), then the working upload
  // entries unchanged. A plain button, never disabled — the sample photo
  // is always a readable input.
  const sampleCta = (
    <div className="cs-sample-cta">
      <button
        className="ss-primary"
        data-tool-input="sample-instant"
        type="button"
        onClick={runSampleNow}
      >
        {s.tool.sampleRunCta}
      </button>
      <p className="cs-hint">{s.tool.sampleRunNote}</p>
    </div>
  );

  const inputPane = (
    <div className="cs-inputs">
      {sampleCta}
      {thumbStrip}
      <div className="cs-upload-row">
      <div
        className="cs-field"
        onDragLeave={() => setDragOver(false)}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          onPersonPicked(e.dataTransfer.files);
        }}
      >
        <label className="cs-field-label" htmlFor="cs-person">{s.tool.photoLabel}</label>
        <Dropzone className="cs-drop-wrap" over={dragOver}>
            {/* A real button this time: the sample photo used to be an img
                with role="button", which died as a click target (inspection
                2027-01-01, two dead clicks). A native button presses like
                every other control and carries its own hover/focus ring. */}
            {usingSample ? (
              <button
                aria-label={SAMPLE_RUN_LABEL}
                className="cs-sample-photo-btn"
                data-tool-input="personphoto-sample"
                role="button"
                style={{
                  background: "transparent",
                  border: "none",
                  borderRadius: "var(--radius-s)",
                  boxShadow: sampleHover ? "0 0 0 2px var(--accent)" : "none",
                  cursor: "pointer",
                  display: "block",
                  lineHeight: 0,
                  maxWidth: "100%",
                  outline: sampleFocus ? "2px solid var(--accent)" : undefined,
                  outlineOffset: 2,
                  padding: 0,
                  pointerEvents: "auto",
                  transition: "box-shadow 120ms ease",
                }}
                title={SAMPLE_RUN_LABEL}
                type="button"
                onBlur={() => setSampleFocus(false)}
                onClick={runSampleSwap}
                onFocus={() => setSampleFocus(true)}
                onMouseEnter={() => setSampleHover(true)}
                onMouseLeave={() => setSampleHover(false)}
              >
                <img alt={s.tool.sampleAlt} className="cs-drop-thumb" src={personUrl} />
              </button>
            ) : (
              <img alt={s.tool.photoFieldLabel} className="cs-drop-thumb" src={personUrl} />
            )}
            <span aria-live="polite" className="cs-drop-text">
              {usingSample ? s.tool.sampleLoaded : personFile ? PHOTO_SELECTED_LINE : s.tool.dropText}
            </span>
            <button
              className="ss-file ss-secondary"
              data-tool-input="personphoto-choose"
              type="button"
              onClick={openPersonPicker}
            >
              {personFile ? s.tool.changePhoto : s.tool.choosePhoto}
            </button>
            {pickerNote === "person" ? (
              <span className="cs-hint" role="status">{s.tool.pickerUnavailable}</span>
            ) : null}
            <input
              ref={personInputRef}
              accept="image/jpeg,image/png,image/webp"
              className="ss-file-input"
              data-tool-input="personphoto"
              id="cs-person"
              name="personfile"
              tabIndex={-1}
              type="file"
              onChange={(e) => onPersonPicked(e.target.files)}
            />
          </Dropzone>
        <span className="cs-hint">{personFile ? personFile.name : s.tool.photoHint}</span>
        <button className="ss-choose cs-quiet" type="button" onClick={useSample}>
          {s.tool.sampleAction}
        </button>
      </div>
      <div
        className="cs-field"
        onDragLeave={() => setRefDragOver(false)}
        onDragOver={(e) => {
          e.preventDefault();
          setRefDragOver(true);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setRefDragOver(false);
          onRefPicked(e.dataTransfer.files);
        }}
      >
        <label className="cs-field-label" htmlFor="cs-ref">{s.tool.referenceLabel}</label>
        <Dropzone className="cs-drop-wrap" over={refDragOver}>
            {refUrl ? <img alt={s.tool.referenceAlt} className="cs-drop-thumb" src={refUrl} /> : null}
            <span className="cs-drop-text">{refFile ? refFile.name : s.tool.refDropText}</span>
            <button
              className="ss-file ss-secondary"
              data-tool-input="referencegarment-choose"
              type="button"
              onClick={openRefPicker}
            >
              {refFile ? s.tool.changeReference : s.tool.chooseReference}
            </button>
            {pickerNote === "reference" ? (
              <span className="cs-hint" role="status">{s.tool.pickerUnavailable}</span>
            ) : null}
            <input
              ref={refInputRef}
              accept="image/jpeg,image/png,image/webp"
              className="ss-file-input"
              data-tool-input="referencegarment"
              id="cs-ref"
              name="referencegarment"
              tabIndex={-1}
              type="file"
              onChange={(e) => onRefPicked(e.target.files)}
            />
          </Dropzone>
        <span className="cs-hint">{refFile ? refFile.name : s.tool.referenceHint}</span>
        <button className="ss-choose cs-quiet" type="button" onClick={loadRefSample}>
          {s.tool.refSampleAction}
        </button>
      </div>
      </div>
      <p className="cs-hint cs-usage-hint">{s.tool.usageHint}</p>
      {/* Outfit choices join only after the first result has rendered: the
          first step asks for nothing but a photo (and the CTA above). */}
      {outfitOpen ? (
      <div aria-label={s.tool.outfitGroupLabel} className="cs-outfit" role="group">
        <div className="cs-field">
          <span className="cs-field-label" id="cs-source-label">{s.tool.sourceLabel}</span>
          <div aria-labelledby="cs-source-label" className="cs-source" data-tool-input="outfitsource" role="group">
            {(["preset", "reference", "description"] as const).map((key) => {
              const on = source === key;
              return (
                <button
                  aria-pressed={on}
                  className={`cs-preset${on ? " cs-preset-on" : ""}`}
                  data-tool-value={key}
                  key={key}
                  type="button"
                  onClick={() => {
                    setSource(key);
                    setSourceTouched(true);
                  }}
                >
                  {s.tool.sources[key]}
                </button>
              );
            })}
          </div>
          <p className="cs-hint cs-source-helper">{s.tool.sourceHelper}</p>
          <span className="cs-hint">
            {source === "preset" ? s.tool.sourcePresetNote : source === "reference" ? s.tool.sourceReferenceNote : s.tool.sourceDescriptionNote}
          </span>
        </div>
        <div className="cs-field">
          <span className="cs-field-label" id="cs-preset-label">{s.tool.presetLabel}</span>
          <div aria-labelledby="cs-preset-label" className="cs-presets" data-tool-input="presetoutfit" role="group">
            <p className="cs-group-label">{s.tool.presetGroupHer}</p>
            <div className="cs-preset-row">
              {(["dress", "lbd", "trench", "leather"] as const).map(presetChip)}
            </div>
            <p className="cs-group-label">{s.tool.presetGroupHim}</p>
            <div className="cs-preset-row">
              {(["suit", "blazer", "tshirt", "hoodie"] as const).map(presetChip)}
            </div>
          </div>
          <span aria-live="polite" className="cs-hint">{s.tool.presetHints[preset as keyof typeof s.tool.presetHints]}</span>
        </div>
        <div className="cs-field">
          <label className="cs-field-label" htmlFor="cs-description">{s.tool.descriptionLabel}</label>
          <textarea
            ref={descRef}
            className="cs-textarea"
            data-tool-input="outfitdescription"
            id="cs-description"
            name="outfitdescription"
            placeholder={s.tool.descriptionPlaceholder}
            rows={2}
            defaultValue={description}
            onChange={(e) => {
              setDescription(e.target.value);
              if (e.target.value.trim()) {
                setSource("description");
                setSourceTouched(true);
              }
            }}
          />
          <span className="cs-hint">{s.tool.descriptionHint}</span>
        </div>
      </div>
      ) : null}
      <PrimaryAction
        className="cs-run"
        data-jtbd-action="generate-swap"
        hint={
          missing === "description"
            ? s.tool.descriptionMissingHint
            : missing === "reference"
              ? s.tool.referenceMissingHint
              : s.tool.notReadyHint
        }
        onClick={() => run()}
      >
        {working ? <span aria-hidden="true" className="cs-spin cs-spin-run" /> : null}
        {working
          ? s.tool.primaryWorking
          : phase === "done"
            ? s.tool.primaryAgain
            : missing === "description"
              ? s.tool.primaryNeedsDescription
              : missing === "reference"
                ? s.tool.primaryNeedsReference
                : ready
                  ? s.tool.primaryReady
                  : s.tool.primaryNotReady}
      </PrimaryAction>
      {working ? (
        <p className="cs-status cs-run-status" role="status">
          <span aria-hidden="true" className="cs-spin" />
          {stageSentence}
        </p>
      ) : null}
    </div>
  );

  // The 12-30 design's result pane: the after image alone fills the mirror
  // frame — no before/after comparison slider in any form (hard line) — with
  // Download as the primary action and Swap again as the secondary one. The
  // live region sits on the pane itself, so the site sheet's `.cs-mirror > …`
  // frame rules keep matching the pane's direct children (this wrapper-free
  // structure is what fixes the stacked/broken result layout).
  const resultPane = (
    <div
      aria-atomic="true"
      aria-live="polite"
      className="cs-mirror"
      data-tool-output={phase === "done" ? "result" : undefined}
    >
      {phase === "error" ? (
        <div className="cs-error" role="alert">
          <p className="cs-error-title">{s.tool.errorTitle}</p>
          <p className="cs-hint">{inline(errorDetail ?? s.tool.errorGeneric)}</p>
          <button className="ss-secondary" type="button" onClick={() => run()}>
            {s.tool.errorRetry}
          </button>
        </div>
      ) : null}
      {resultUrl && phase !== "error" ? (
        <>
          <img alt={caption ?? s.tool.resultImageAlt} className="cs-result-img" src={resultUrl} />
          {caption ? <p className="cs-caption">{caption}</p> : null}
          {resultDims ? <p className="cs-dims">{resultDims}</p> : null}
          {usedCloud && remaining !== null ? (
            <p className="cs-hint">{fill(s.tool.cloudRemaining, { n: String(remaining) })}</p>
          ) : null}
          <div className="cs-result-actions">
            <a
              className="ss-primary"
              data-shipsite-export="png"
              download="clothes-swap.png"
              href={resultUrl}
              onClick={(event) => {
                safeTrack("tool_job", {
                  next: "download",
                  outcome: "success",
                  fmt: "png",
                  lane: usedCloud ? "cloud" : "device",
                });
                if (!gateDoneRef.current) {
                  // First download of the session meets the soft gate; the
                  // sheet's own dismiss finishes the download either way.
                  event.preventDefault();
                  void handleDownloadGate();
                }
              }}
            >
              {s.tool.download}
            </a>
            <button className="ss-secondary" type="button" onClick={swapAgain}>
              {s.tool.primaryAgain}
            </button>
            <button className="ss-choose" type="button" onClick={startOver}>
              {s.tool.startOver}
            </button>
          </div>
          {gate ? (
            <div aria-labelledby="cs-gate-title" className="cs-gate" role="dialog">
              {gate === "signin" ? (
                <>
                  <p className="cs-gate-title" id="cs-gate-title">{s.tool.gateTitle}</p>
                  <p className="cs-hint">{s.tool.gateLead}</p>
                  <a className="ss-choose" href="/api/auth/google/start?returnTo=%2F">{s.tool.gateSignIn}</a>
                  <button className="cs-gate-dismiss" type="button" onClick={downloadAnyway}>{s.tool.gateDismiss}</button>
                </>
              ) : (
                <>
                  <p className="cs-gate-title" id="cs-gate-title">{s.tool.gateSoon}</p>
                  <button className="cs-gate-dismiss" type="button" onClick={() => setGate(null)}>{s.tool.gateClose}</button>
                </>
              )}
            </div>
          ) : null}
        </>
      ) : (
        <div className="cs-mirror-empty" data-state="empty">
          <svg aria-hidden="true" className="cs-mirror-svg" focusable="false" viewBox="0 0 64 80">
            <ellipse cx="32" cy="40" fill="none" rx="26" ry="34" stroke="currentColor" strokeWidth="2.5" />
            <path d="M32 8V3" stroke="currentColor" strokeWidth="2.5" />
            <path d="M14 62 8 76M50 62l6 14" stroke="currentColor" strokeWidth="2.5" />
          </svg>
          <p>{working ? s.tool.workingTitle : s.tool.mirrorEmpty}</p>
        </div>
      )}
      {working ? (
        <div className="cs-working">
          <p className="cs-status">
            <span aria-hidden="true" className="cs-spin" />
            {stageSentence}
          </p>
          <ol className="cs-stages" data-lane={usedCloud ? "cloud" : "device"}>
            {s.tool.stages.map((name, index) => (
              <li
                aria-current={index === stage ? "step" : undefined}
                className="cs-stage"
                data-state={index < stage ? "done" : index === stage ? "now" : "next"}
                key={name}
              >
                <span aria-hidden="true" className="cs-stage-mark">{index < stage ? "✓" : ""}</span>
                {name}
              </li>
            ))}
          </ol>
          <p className="cs-hint">
            {stageWord}
            {elapsed >= 3 ? ` · ${elapsed}s` : ""}
          </p>
          {stage === 1 ? <p className="cs-hint">{s.tool.modelStageNote}</p> : null}
          <p className="cs-hint">{usedCloud ? s.tool.workingMetaCloud : s.tool.workingMetaFree}</p>
        </div>
      ) : null}
    </div>
  );

  const optionsPane = (
    <div className="cs-more">
      <label className="cs-switch">
        <input checked={keepFile} name="keepfile" type="checkbox" onChange={(e) => setKeepFile(e.target.checked)} />
        <span>{s.tool.keepFileLabel}</span>
      </label>
    </div>
  );

  return (
    <>
      <div ref={rootRef} data-capability="clothes-swap" data-operation="tool-spec" data-state={state}>
        <ToolFrame
          error={phase === "error" ? errorCode : undefined}
          input={inputPane}
          label={s.tool.regionLabel}
          options={optionsPane}
          optionsLabel={s.tool.moreOptions}
          result={resultPane}
          state={state}
        />
      </div>
      <p className="cs-smallprint">{inline(s.tool.privacyLine)}</p>
    </>
  );
}
