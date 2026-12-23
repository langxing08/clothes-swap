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
  PRESET_KEYS,
  PRESET_OUTFITS,
  extractReferenceFabric,
  outfitFromDescription,
  runDeviceSwap,
  type OutfitSpec,
} from "./swap-engine";

type Phase = "empty" | "working" | "done" | "error" | "hint";
type Source = "preset" | "reference" | "description";

const SAMPLE_PHOTO = "/examples/sample-person.jpg";
const REF_SAMPLE = "/examples/ref-outfit.jpg";
const MODEL_BASE = "/models/";
const MAX_UPLOAD = 15 * 1024 * 1024;
const MIME_OK = new Set(["image/jpeg", "image/png", "image/webp"]);
const STAGE_BASE = [4, 18, 45, 64, 92];
const STAGE_SPAN = [12, 25, 17, 26, 7];
const CLOUD_SECONDS = 60; // the contract's "about a minute" for a cloud swap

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

// Cloud photos travel as multipart files (backend contract), so the client
// needs no data-URI helper.

// The provider takes a minute or two; the cloud lane answers in one call, so
// nothing polls it any more.

// The paid funnel's first_paid_use fires once per page load, on the first
// paid cloud swap that actually completes.
let firstPaidLogged = false;

export function SwapTool({ strings: s, offer }: { strings: UiStrings; offer: PaywallOffer | null }) {
  const [personFile, setPersonFile] = useState<File | null>(null);
  const [personUrl, setPersonUrl] = useState<string>(SAMPLE_PHOTO);
  const [usingSample, setUsingSample] = useState(true);
  const [source, setSource] = useState<Source>("preset");
  const [sourceTouched, setSourceTouched] = useState(false);
  const [preset, setPreset] = useState("grey-tshirt");
  const [refFile, setRefFile] = useState<File | null>(null);
  const [refUrl, setRefUrl] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [keepFile, setKeepFile] = useState(true);
  const [phase, setPhase] = useState<Phase>("empty");
  const [answer, setAnswer] = useState<string | null>(null);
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
  const state: "idle" | "working" | "success" | "error" = working ? "working" : phase === "done" ? "success" : phase === "error" || phase === "hint" ? "error" : "idle";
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
    setAnswer(null);
    setPhase("empty");
  };

  const onPersonPicked = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) {
      // The picker was closed empty (or the input was cleared): fall back to
      // the honest empty state instead of silently keeping the sample.
      setUsingSample(false);
      return;
    }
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
    setAnswer(null);
    if (phase === "hint") setPhase("empty");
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
    // The photo is the tool's first step: a press with no photo answers in
    // the mirror with what to give (a file, or the built-in sample) and
    // keeps every field and setting exactly as the visitor left them.
    if (!personFile && !usingSample) {
      setAnswer(s.tool.photoMissingAnswer);
      setPhase("hint");
      personInputRef.current?.focus({ preventScroll: true });
      track("tool_job", { next: "photo", outcome: "hint" });
      return;
    }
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
      setAnswer(activeNow === "description" ? s.tool.descriptionMissingHint : s.tool.referenceMissingHint);
      setPhase("hint");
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
        // The cloud swap is one synchronous call (backend contract): multipart
        // person_image + garment_image/preset/description in, result_png out.
        const personBlob = personFile ?? (await (await fetch(SAMPLE_PHOTO)).blob());
        const form = new FormData();
        form.append("person_image", personBlob, "person.jpg");
        if (activeNow === "reference" && refFile) form.append("garment_image", refFile, "garment.jpg");
        if (activeNow === "description") form.append("description", descNow);
        if (activeNow === "preset") form.append("preset", presetNow);
        onProgress(1, 0.25);
        const result = await fetch("/api/swap/cloud", { method: "POST", body: form });
        const data = (await result.json().catch(() => null)) as { result_png?: string; swaps_remaining?: number | null } | null;
        if (result.status === 401) throw new SwapFailure("cloud_signin", s.tool.errorCloudSignin);
        if (result.status === 402) throw new SwapFailure("cloud_upgrade", s.tool.errorCloudUpgrade);
        if (result.status === 403) throw new SwapFailure("cloud_credits", s.tool.errorCloudCredits);
        if (result.status === 422) throw new SwapFailure("cloud_blocked", s.tool.errorCloudBlocked);
        if (result.status === 503) throw new SwapFailure("cloud_key", s.tool.errorCloudKey);
        if (!result.ok || !data?.result_png) throw new SwapFailure("cloud_failed", s.tool.errorCloudFailed);
        left = typeof data.swaps_remaining === "number" ? data.swaps_remaining : null;
        onProgress(s.tool.stages.length - 1, 0.9);
        url = data.result_png;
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
                data-tool-input="csperson"
                id="cs-person"
                name="personfile"
                type="file"
                onChange={(e) => onPersonPicked(e.target.files)}
              />
            }
            over={dragOver}
          >
            {usingSample || personFile ? (
              <img alt={usingSample ? s.tool.sampleAlt : s.tool.photoFieldLabel} className="cs-drop-thumb" src={personUrl} />
            ) : null}
            <span className="cs-drop-text">{usingSample ? s.tool.sampleLoaded : personFile ? personFile.name : s.tool.dropText}</span>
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
                data-tool-input="csgarment"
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
      <div aria-label={s.tool.outfitGroupLabel} className="cs-outfit" role="group">
        <div className="cs-field">
          <label className="cs-field-label" htmlFor="cs-source">{s.tool.sourceLabel}</label>
          <select
            className="cs-select"
            id="cs-source"
            name="outfitsource"
            value={source}
            onChange={(e) => {
              setSource(e.target.value as Source);
              setSourceTouched(true);
            }}
          >
            <option value="preset">{s.tool.sources.preset}</option>
            <option value="reference">{s.tool.sources.reference}</option>
            <option value="description">{s.tool.sources.description}</option>
          </select>
          <span className="cs-hint">
            {source === "preset" ? s.tool.sourcePresetNote : source === "reference" ? s.tool.sourceReferenceNote : s.tool.sourceDescriptionNote}
          </span>
        </div>
        <div className="cs-field">
          <label className="cs-field-label" htmlFor="cs-preset">{s.tool.presetLabel}</label>
          <select
            className="cs-select"
            data-tool-input="cspreset"
            id="cs-preset"
            name="cspreset"
            value={preset}
            onChange={(e) => {
              setPreset(e.target.value as keyof typeof PRESET_OUTFITS);
              setSource("preset");
              setSourceTouched(true);
            }}
          >
            {PRESET_KEYS.map((key) => (
              <option key={key} value={key}>{s.tool.presets[key]}</option>
            ))}
          </select>
          <span aria-live="polite" className="cs-hint">{s.tool.presetHints[preset as keyof typeof s.tool.presetHints]}</span>
        </div>
        <div className="cs-field">
          <label className="cs-field-label" htmlFor="cs-description">{s.tool.descriptionLabel}</label>
          <textarea
            ref={descRef}
            className="cs-textarea"
            data-tool-input="csdesc"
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
      <PrimaryAction
        className="cs-run"
        data-jtbd-action="generate-swap"
        data-ready={!working && (personFile !== null || usingSample) ? "" : undefined}
        onClick={run}
      >
        {working ? <span aria-hidden="true" className="cs-spin cs-spin-run" /> : null}
        {working
          ? s.tool.primaryWorking
          : phase === "done"
            ? s.tool.primaryAgain
            : !personFile && !usingSample
              ? s.tool.primaryNotReady
              : missing === "description"
                ? s.tool.primaryNeedsDescription
                : missing === "reference"
                  ? s.tool.primaryNeedsReference
                  : s.tool.primaryReady}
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
    <div className="cs-mirror">
      <div className="cs-answer" data-tool-output={phase === "hint" && answer ? "answer" : "empty"}>
        {phase === "hint" && answer ? (
          <div className="cs-answer-card" role="status">
            <p>{answer}</p>
            <button className="ss-choose" type="button" onClick={useSample}>{s.tool.sampleAction}</button>
          </div>
        ) : null}
      </div>
      <div className="cs-mirror-media" data-tool-output={phase === "done" ? "result" : "empty"}>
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
              className="ss-secondary"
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
    </div>
  );

  const optionsPane = (
    <div className="cs-more">
      <label className="cs-switch">
        <input checked={keepFile} name="keepfile" type="checkbox" onChange={(e) => setKeepFile(e.target.checked)} />
        <span>{s.tool.keepFileLabel}</span>
      </label>
      <div className="cs-tune">
        <div className="cs-field">
          <label className="cs-field-label" htmlFor="cs-size">{s.tool.garmentSizeLabel}</label>
          <input
            className="cs-number"
            data-tool-input="cssize"
            defaultValue={100}
            id="cs-size"
            max={160}
            min={60}
            name="cssize"
            step={5}
            type="number"
          />
        </div>
        <div className="cs-field">
          <label className="cs-field-label" htmlFor="cs-posy">{s.tool.garmentPosYLabel}</label>
          <input
            className="cs-number"
            data-tool-input="csposy"
            defaultValue={0}
            id="cs-posy"
            max={30}
            min={-30}
            name="csposy"
            step={1}
            type="number"
          />
        </div>
        <div className="cs-field">
          <label className="cs-field-label" htmlFor="cs-op">{s.tool.garmentOpacityLabel}</label>
          <input
            className="cs-number"
            data-tool-input="csop"
            defaultValue={100}
            id="cs-op"
            max={100}
            min={30}
            name="csop"
            step={5}
            type="number"
          />
        </div>
        <div className="cs-field">
          <label className="cs-field-label" htmlFor="cs-blend">{s.tool.garmentBlendLabel}</label>
          <input
            className="cs-number"
            data-tool-input="csblend"
            defaultValue={30}
            id="cs-blend"
            max={80}
            min={0}
            name="csblend"
            step={5}
            type="number"
          />
        </div>
      </div>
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
