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
import type { CSSProperties } from "react";
import { Dropzone, PrimaryAction, ToolFrame, inline } from "../Layout";
import { track, trackSeen } from "../../lib/shipsite-events";
import type { UiStrings } from "../../lib/ui-strings";
import { OfferCard, WaitCompare, type PaywallOffer } from "../Paywall";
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
const STAGE_BASE = [4, 18, 45, 64, 92];
const STAGE_SPAN = [12, 25, 17, 26, 7];
const CLOUD_SECONDS = 60; // the contract's "about a minute" for a cloud swap

const PRESET_KEYS = Object.keys(PRESET_OUTFITS);
const rgbCss = (rgb: readonly [number, number, number]): string =>
  `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;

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
    if (data.status === "succeeded" && data.result_url) return data.result_url;
    if (data.status === "failed") throw new SwapFailure("cloud_failed", failMessage);
  }
  throw new SwapFailure("cloud_failed", failMessage);
}

// The paid funnel's first_paid_use fires once per page load, on the first
// paid cloud swap that actually completes.
let firstPaidLogged = false;

export function SwapTool({ strings: s, offer }: { strings: UiStrings; offer: PaywallOffer | null }) {
  const [personFile, setPersonFile] = useState<File | null>(null);
  const [personUrl, setPersonUrl] = useState<string>(SAMPLE_PHOTO);
  const [usingSample, setUsingSample] = useState(true);
  const [source, setSource] = useState<Source>("preset");
  const [sourceTouched, setSourceTouched] = useState(false);
  const [preset, setPreset] = useState("dress");
  const [refFile, setRefFile] = useState<File | null>(null);
  const [refUrl, setRefUrl] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [keepFile, setKeepFile] = useState(true);
  const [phase, setPhase] = useState<Phase>("empty");
  const [stage, setStage] = useState(0);
  const [progress, setProgress] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [usedCloud, setUsedCloud] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [errorCode, setErrorCode] = useState("error");
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultDims, setResultDims] = useState<string | null>(null);
  const [caption, setCaption] = useState<string | null>(null);
  const [split, setSplit] = useState(62);
  const [dragOver, setDragOver] = useState(false);
  const [refDragOver, setRefDragOver] = useState(false);
  const [cloud, setCloud] = useState<{ allowed: boolean; remaining: number | null }>({
    allowed: false,
    remaining: null,
  });

  const startedAtRef = useRef(0);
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

  const splitRafRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (splitRafRef.current) cancelAnimationFrame(splitRafRef.current);
  }, []);

  // P32: when a result lands, the compare handle plays one short reveal
  // (62% → 40% so the before and the swap sit side by side), exactly once,
  // unless the visitor asked for reduced motion — then it sits still.
  const revealCompare = () => {
    if (splitRafRef.current) cancelAnimationFrame(splitRafRef.current);
    const still =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      setSplit(40);
      return;
    }
    const t0 = performance.now();
    const dur = 900;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / dur);
      const eased = 0.5 - Math.cos(Math.PI * p) / 2;
      setSplit(Math.round(62 + (40 - 62) * eased));
      splitRafRef.current = p < 1 ? requestAnimationFrame(step) : null;
    };
    splitRafRef.current = requestAnimationFrame(step);
  };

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
    track("tool_job", { next: "photo", outcome: "failure", lane: "device" });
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
    setProgress(0);
    setPhase("empty");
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

  const onProgress = (st: number, frac: number) => {
    const base = STAGE_BASE[st] ?? 0;
    const span = STAGE_SPAN[st] ?? 0;
    setStage(Math.min(st, s.tool.stages.length - 1));
    setProgress(Math.min(99, base + frac * span));
  };

  const decodePerson = async (): Promise<ImageBitmap> => {
    try {
      if (!personFile) {
        const res = await fetch(SAMPLE_PHOTO);
        if (!res.ok) throw new Error("sample fetch failed");
        return await createImageBitmap(await res.blob());
      }
      return await createImageBitmap(personFile);
    } catch {
      throw new SwapFailure("decode_failed", s.tool.errorDecode);
    }
  };

  const pickPreset = (key: string): OutfitSpec => {
    const entry = (PRESET_OUTFITS as Record<string, OutfitSpec | { spec: OutfitSpec }>)[key];
    if (!entry) throw new SwapFailure("device_failed", s.tool.errorModel);
    return "spec" in entry ? entry.spec : entry;
  };

  const buildOutfit = async (activeNow: Source, descNow: string, presetNow: string): Promise<OutfitSpec> => {
    if (activeNow === "description") return outfitFromDescription(descNow);
    if (activeNow === "reference" && refFile) {
      try {
        const refBitmap = await createImageBitmap(refFile);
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

  const run = async () => {
    if (working) return;
    // Trust the live DOM at press time: a fill that bypasses React (an
    // automated sample runner, a browser form restore) must still run on
    // what the fields actually hold. A visitor typing reaches both, so
    // for them the DOM and the state are the same value.
    const descNow = (descRef.current?.value ?? description).trim();
    // The preset lives in React state (chips are buttons, not a select), so
    // the chip a sample runner or visitor pressed last is what runs.
    const presetNow = preset;
    const activeNow: Source = sourceTouched
      ? source
      : descNow
        ? "description"
        : refFile
          ? "reference"
          : "preset";
    const missingOutfit =
      activeNow === "description" ? !descNow : activeNow === "reference" ? !refFile : false;
    if (missingOutfit) {
      const el = activeNow === "description" ? descRef.current : refInputRef.current;
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus({ preventScroll: true });
      return;
    }
    const lane = laneNow;
    setPhase("working");
    setStage(0);
    setProgress(4);
    setElapsed(0);
    setUsedCloud(lane === "cloud");
    setErrorCode("error");
    setErrorDetail(null);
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
        const personBlob = personFile ?? (await (await fetch(SAMPLE_PHOTO)).blob());
        const personUri = await blobToDataUri(personBlob);
        const referenceUri = activeNow === "reference" && refFile ? await blobToDataUri(refFile) : null;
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
          track("first_paid_use", { moment: "cloud_swap" });
        }
      } else {
        const bitmap = await decodePerson();
        const outfit = await buildOutfit(activeNow, descNow, presetNow);
        const outcome = await runDeviceSwap({ bitmap, outfit, modelBase: MODEL_BASE, onProgress });
        bitmap.close();
        url = outcome.url;
        dims = `${outcome.width}×${outcome.height}`;
        deviceMsRef.current = Date.now() - startedAtRef.current;
      }
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = url.startsWith("blob:") ? url : null;
      setResultUrl(url);
      setResultDims(dims);
      setCaption(captionFor(activeNow, descNow, presetNow));
      setRemaining(left);
      if (left !== null) setCloud((c) => ({ ...c, remaining: left }));
      revealCompare();
      setProgress(100);
      setPhase("done");
      track("tool_job", { lane, source: activeNow, ms: Date.now() - startedAtRef.current, outcome: "success" });
      loadPlan();
    } catch (err) {
      const failure = err instanceof SwapFailure ? err : null;
      setErrorCode(failure ? failure.code : "device_failed");
      setErrorDetail(failure ? failure.message : s.tool.errorModel);
      setPhase("error");
      track("tool_job", { lane, source: activeNow, ms: Date.now() - startedAtRef.current, outcome: "failure" });
    } finally {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
  };

  const startOver = () => {
    track("tool_job", {
      next: "another",
      outcome: phase === "done" ? "success" : "failure",
      lane: usedCloud ? "cloud" : "device",
      ms: startedAtRef.current ? Date.now() - startedAtRef.current : 0,
    });
    clearResult();
  };

  useEffect(() => {
    if (working && !usedCloud && offer && deviceMsRef.current !== null) {
      trackSeen("paywall_shown", { moment: "wait", where: "processing", sells: true });
    }
  }, [working, usedCloud, offer]);

  useEffect(() => {
    if (phase === "done" && !usedCloud && offer) {
      trackSeen("paywall_shown", { moment: "result", where: "result", sells: true });
    }
  }, [phase, usedCloud, offer]);

  const inputPane = (
    <div className="cs-inputs">
      <section className="cs-step">
      <h3 className="cs-step-head">
        <span aria-hidden="true" className="cs-step-num">1</span>
        {s.tool.stepPhotos}
      </h3>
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
        <Dropzone
            choose={personFile ? s.tool.changePhoto : s.tool.choosePhoto}
            className="cs-drop-wrap"
            file={
              <input
                ref={personInputRef}
                accept="image/jpeg,image/png,image/webp"
                className="ss-file-input"
                data-tool-input="personphoto"
                id="cs-person"
                name="personfile"
                type="file"
                onChange={(e) => onPersonPicked(e.target.files)}
              />
            }
            over={dragOver}
          >
            <img alt={usingSample ? s.tool.sampleAlt : s.tool.photoFieldLabel} className="cs-drop-thumb" src={personUrl} />
            <span className="cs-drop-text">{usingSample ? s.tool.sampleLoaded : s.tool.dropText}</span>
          </Dropzone>
        <span className="cs-hint">{personFile ? personFile.name : s.tool.photoHint}</span>
        <button className="ss-choose" type="button" onClick={useSample}>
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
        <Dropzone
            choose={refFile ? s.tool.changeReference : s.tool.chooseReference}
            className="cs-drop-wrap"
            file={
              <input
                ref={refInputRef}
                accept="image/jpeg,image/png,image/webp"
                className="ss-file-input"
                data-tool-input="referencegarment"
                id="cs-ref"
                name="referencegarment"
                type="file"
                onChange={(e) => onRefPicked(e.target.files)}
              />
            }
            over={refDragOver}
          >
            {refUrl ? <img alt={s.tool.referenceAlt} className="cs-drop-thumb" src={refUrl} /> : null}
            <span className="cs-drop-text">{refFile ? refFile.name : s.tool.refDropText}</span>
          </Dropzone>
        <span className="cs-hint">{refFile ? refFile.name : s.tool.referenceHint}</span>
        <button className="ss-choose" type="button" onClick={loadRefSample}>
          {s.tool.refSampleAction}
        </button>
      </div>
      </div>
      <p className="cs-hint cs-usage-hint">{s.tool.usageHint}</p>
      </section>
      <section className="cs-step">
      <h3 className="cs-step-head" id="cs-outfit-step">
        <span aria-hidden="true" className="cs-step-num">2</span>
        {s.tool.outfitGroupLabel}
      </h3>
      <div aria-labelledby="cs-outfit-step" className="cs-outfit" role="group">
        <div className="cs-field">
          <span className="cs-field-label" id="cs-source-label">{s.tool.sourceLabel}</span>
          <div aria-labelledby="cs-source-label" className="cs-segmented" data-tool-input="outfitsource" role="radiogroup">
            {(["preset", "reference", "description"] as const).map((key) => (
              <label className={`cs-seg${source === key ? " cs-seg-on" : ""}`} data-tool-value={key} key={key}>
                <input
                  checked={source === key}
                  name="outfitsource"
                  type="radio"
                  value={key}
                  onChange={() => {
                    setSource(key);
                    setSourceTouched(true);
                  }}
                />
                <span aria-hidden="true">{s.tool.sources[key]}</span>
              </label>
            ))}
          </div>
          <span className="cs-hint">
            {source === "preset" ? s.tool.sourcePresetNote : source === "reference" ? s.tool.sourceReferenceNote : s.tool.sourceDescriptionNote}
          </span>
        </div>
        <div className="cs-field">
          <span className="cs-field-label" id="cs-preset-label">{s.tool.presetLabel}</span>
          <div aria-labelledby="cs-preset-label" className="cs-presets cs-preset-row" data-tool-input="presetoutfit" role="radiogroup">
            {PRESET_KEYS.map((key) => {
              const on = preset === key;
              const outfit = PRESET_OUTFITS[key];
              const swatches = [outfit.spec.top, outfit.spec.bottom].flatMap((fabric) => (fabric ? [rgbCss(fabric.rgb)] : []));
              return (
                <label className={`cs-preset${on ? " cs-preset-on" : ""}`} data-tool-value={key} key={key}>
                  <input
                    checked={on}
                    className="cs-preset-input"
                    name="presetoutfit"
                    type="radio"
                    value={outfit.label}
                    onChange={() => {
                      setPreset(key);
                      setSource("preset");
                      setSourceTouched(true);
                    }}
                  />
                  <span aria-hidden="true" className="cs-preset-check">✓</span>
                  <span className="cs-preset-name">{s.tool.presets[key as keyof typeof s.tool.presets]}</span>
                  <span aria-hidden="true" className="cs-preset-swatch">
                    {swatches.map((swatch, at) => (
                      <i key={at} style={{ background: swatch }} />
                    ))}
                  </span>
                </label>
              );
            })}
          </div>
          <span aria-live="polite" className="cs-hint">{s.tool.presetHints[preset as keyof typeof s.tool.presetHints]}</span>
        </div>
        <div className="cs-field" hidden={active !== "description"}>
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
      </section>
      <PrimaryAction
        aria-disabled={!ready}
        className="cs-run"
        data-jtbd-action="generate-swap"
        hint={
          missing === "description"
            ? s.tool.descriptionMissingHint
            : missing === "reference"
              ? s.tool.referenceMissingHint
              : s.tool.notReadyHint
        }
        onClick={run}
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

  const resultPane = (
    <div className="cs-mirror" data-tool-output={phase === "done" ? "result" : undefined}>
      {phase === "error" ? (
        <div className="cs-error" role="alert">
          <p className="cs-error-title">{s.tool.errorTitle}</p>
          <p className="cs-hint">{inline(errorDetail ?? s.tool.errorGeneric)}</p>
        </div>
      ) : null}
      {resultUrl ? (
        <>
          <div className="cs-compare" style={{ "--split": `${split}%` } as CSSProperties}>
            <img alt={s.tool.compareBefore} className="cs-compare-img" src={personUrl} />
            <img alt={caption ?? s.tool.compareAfter} className="cs-compare-after" src={resultUrl} />
            <div aria-hidden="true" className="cs-compare-line" />
          </div>
          <input
            aria-label={s.tool.compareLabel}
            aria-valuetext={fill(s.tool.compareReadout, { before: String(split), after: String(100 - split) })}
            className="cs-compare-slider"
            max={100}
            min={0}
            type="range"
            value={split}
            onChange={(e) => {
              if (splitRafRef.current) cancelAnimationFrame(splitRafRef.current);
              setSplit(Number(e.target.value));
            }}
          />
          <p className="cs-readout">{fill(s.tool.compareReadout, { before: String(split), after: String(100 - split) })}</p>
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
                track("tool_job", {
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
            <button className="ss-secondary" type="button" onClick={run}>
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
          <div
            aria-label={s.tool.workingTitle}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={Math.round(progress)}
            className="cs-bar"
            role="progressbar"
          >
            <div className="cs-bar-run" style={{ width: `${Math.round(progress)}%` }} />
          </div>
          <p className="cs-status">
            <span className="cs-spin" aria-hidden="true" />
            {stageSentence}
          </p>
          <p className="cs-hint">
            {stageWord} · {Math.round(progress)}%{elapsed >= 3 ? ` · ${elapsed}s` : ""}
          </p>
          {stage === 1 ? <p className="cs-hint">{s.tool.modelStageNote}</p> : null}
          <p className="cs-hint">{usedCloud ? s.tool.workingMetaCloud : s.tool.workingMetaFree}</p>
          {working && !usedCloud && offer && deviceMsRef.current !== null ? (
            <WaitCompare
              dismissLabel={s.tool.waitDismiss}
              freeLabel={s.tool.waitFreeLabel}
              freeSeconds={elapsed}
              offer={offer}
              paidLabel={s.tool.waitPaidLabel}
              paidSeconds={CLOUD_SECONDS}
              title={s.tool.waitTitle}
            />
          ) : null}
        </div>
      ) : null}
      {phase === "done" && !usedCloud && offer ? (
        <OfferCard
          bullets={s.tool.resultOfferBullets}
          moment="result"
          offer={offer}
          title={s.tool.resultOfferTitle}
          workaround={s.tool.resultWorkaround}
        />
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
