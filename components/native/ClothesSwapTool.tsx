"use client";

// The swap tool itself: one bounded surface (the kit's ToolFrame) where a
// visitor drops a photo, picks an outfit — a preset, a garment image or a
// description — presses one primary button and watches the result land in
// the mirror. The server does the work (POST /api/generate, the backend
// contract); this component drives the states: not ready, ready, working
// (staged progress + the soft wait note), result (the mirror with a
// before/after slider and the download) and error (next to the control
// that caused it, allowance never spent on a failure). Free-first launch:
// nothing here sells, so the wait note is the honest coming-soon line,
// tracked as paywall_shown with sells: false.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Dropzone, Field, inline, PrimaryAction, ToolFrame } from "../Layout";
import type { Point } from "../Layout";
import { track } from "../../lib/shipsite-events";
import type { UiStrings } from "../../lib/ui-strings";

type Phase = "empty" | "ready" | "working" | "done" | "error";

/** The preset library: eight outfits in two groups; a garment image or a
 * description (the Custom group, just below) covers everything else. */
const PRESET_GROUPS: { group: "female" | "male"; keys: readonly string[] }[] = [
  { group: "female", keys: ["dress", "blouse", "skirt", "gown"] },
  { group: "male", keys: ["t-shirt", "hoodie", "jacket", "suit"] },
];
/** The swap runs on the server; a stalled run stops instead of hanging (P49). */
const RUN_CAP_MS = 240_000;
/** Fill {key} placeholders in a serializable string template. */
const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? "");

export function ClothesSwapTool({ strings: s }: { strings: UiStrings }) {
  const [personFile, setPersonFile] = useState<File | null>(null);
  const [personUrl, setPersonUrl] = useState("");
  const [preset, setPreset] = useState("t-shirt");
  const [garFile, setGarFile] = useState<File | null>(null);
  const [garUrl, setGarUrl] = useState("");
  const [prompt, setPrompt] = useState("");
  const [keepFile, setKeepFile] = useState(true);
  const [sc, setSc] = useState(80);
  const [vy, setVy] = useState(50);
  const [op, setOp] = useState(90);
  const [phase, setPhase] = useState<Phase>("empty");
  const [errorText, setErrorText] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [errorDetail, setErrorDetail] = useState("");
  const [resultUrl, setResultUrl] = useState("");
  const [resultDims, setResultDims] = useState("");
  const [caption, setCaption] = useState("");
  const [remaining, setRemaining] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [showWait, setShowWait] = useState(false);
  const [split, setSplit] = useState(50);
  const [dragOver, setDragOver] = useState(false);
  const timersRef = useRef<number[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const startedAtRef = useRef(0);
  const signatureRef = useRef("");
  const postRunRef = useRef(false);
  const waitShownRef = useRef(false);
  const revealedRef = useRef(false);

  const ready = Boolean(personFile);
  const working = phase === "working";
  const state = working ? "working" : phase === "done" ? "success" : phase === "error" ? "error" : "idle";

  const clearTimers = () => {
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
  };

  useEffect(() => () => {
    clearTimers();
    abortRef.current?.abort();
  }, []);

  // The staged progress a visitor can read while the server works (T8):
  // stage titles, one bar with its value, step dots and the ETA line.
  const beginProgress = () => {
    setProgress(2);
    setStage(0);
    const at = (ms: number, fn: () => void) => timersRef.current.push(window.setTimeout(fn, ms));
    at(1200, () => setProgress(8));
    at(2800, () => { setProgress(13); setStage(1); });
    at(5200, () => { setProgress(18); setStage(2); });
    for (let i = 1; i <= 24; i++) at(5200 + i * 2300, () => setProgress((was) => Math.min(88, Math.max(was, 18 + i * 2.8))));
    at(68000, () => setProgress((was) => Math.max(was, 89)));
    at(110000, () => setProgress((was) => Math.max(was, 93)));
    at(1000, () => setShowWait(false));
    at(15000, () => {
      if (waitShownRef.current) return;
      waitShownRef.current = true;
      setShowWait(true);
      track("paywall_shown", { moment: "wait", where: "processing", reason: "wait", sells: false });
    });
  };

  // Elapsed seconds next to the ETA while the swap runs.
  useEffect(() => {
    if (!working) return;
    const id = window.setInterval(() => setElapsed(Math.round((Date.now() - startedAtRef.current) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [working]);

  // One-time reveal of the difference (P32): the handle sweeps to the middle
  // on first view; reduced motion shows it there at once.
  useEffect(() => {
    if (phase !== "done" || revealedRef.current) return;
    revealedRef.current = true;
    let raf = 0;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setSplit(50);
      return;
    }
    setSplit(86);
    raf = window.requestAnimationFrame(() => window.requestAnimationFrame(() => setSplit(50)));
    return () => window.cancelAnimationFrame(raf);
  }, [phase]);

  useEffect(() => {
    const onHide = () => {
      if (postRunRef.current || (phase !== "done" && phase !== "error")) return;
      track("tool_job", { next: "leave", ms: Date.now() - startedAtRef.current, lane: "cloud", outcome: phase === "done" ? "success" : "failure" });
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, [phase]);

  const signature = () => [personFile?.name, personFile?.size, personFile?.lastModified, preset, garFile?.name, garFile?.size, prompt.trim()].join("|");

  const onPersonPicked = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (personUrl) URL.revokeObjectURL(personUrl);
    setPersonFile(file);
    setPersonUrl(URL.createObjectURL(file));
    if (phase === "empty" || phase === "error") {
      setPhase("ready");
      setErrorText("");
      setErrorCode("");
      setErrorDetail("");
    }
  };

  const onGarmentPicked = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (garUrl) URL.revokeObjectURL(garUrl);
    setGarFile(file);
    setGarUrl(URL.createObjectURL(file));
  };

  const reset = () => {
    if (postRunRef.current === false && (phase === "done" || phase === "error")) {
      track("tool_job", { next: "another", ms: Date.now() - startedAtRef.current, lane: "cloud", outcome: phase === "done" ? "success" : "failure" });
    }
    postRunRef.current = false;
    if (personUrl) URL.revokeObjectURL(personUrl);
    if (garUrl) URL.revokeObjectURL(garUrl);
    setPersonFile(null);
    setPersonUrl("");
    setGarFile(null);
    setGarUrl("");
    setPreset("t-shirt");
    setPrompt("");
    setPhase("empty");
    setErrorText("");
    setErrorCode("");
    setErrorDetail("");
    setResultUrl("");
    setResultDims("");
    setCaption("");
    setRemaining(null);
    setProgress(0);
    setStage(0);
    setShowWait(false);
  };

  const reportJob = (next: string, outcome: string, extra: Record<string, string | number | boolean> = {}) => {
    postRunRef.current = true;
    track("tool_job", { next, outcome, lane: "cloud", ms: Date.now() - startedAtRef.current, ...extra });
  };

  const mapError = (code: string | undefined): string => {
    const c = String(code || "");
    setErrorDetail("");
    if (c === "allowance_exhausted") {
      setErrorCode("allowance_exhausted");
      setErrorDetail(s.tool.errorAllowanceDetail);
      return s.tool.errorAllowanceDay;
    }
    if (c === "unsupported_format") {
      setErrorCode("unsupported_format");
      return s.tool.errorFileType;
    }
    if (c === "too_large") {
      setErrorCode("too_large");
      return s.tool.errorTooLarge;
    }
    if (c === "openai_not_connected") {
      setErrorCode("openai_not_connected");
      return `${s.tool.errorNotConnected} ${s.tool.errorNotConnectedDetail}`;
    }
    setErrorCode(c || "generation_failed");
    return s.tool.errorGeneric;
  };

  const run = async () => {
    if (working) return;
    if (!ready) {
      // Not ready: the press still answers — the hint under the button and
      // the dropzone's focus say what is missing.
      document.getElementById("personfile-input")?.focus();
      return;
    }
    const thisRun = signature();
    if (postRunRef.current === false && (phase === "done" || phase === "error")) {
      track("tool_job", {
        next: thisRun === signatureRef.current ? "retry" : "another",
        outcome: phase === "done" ? "success" : "failure",
        lane: "cloud",
        ms: Date.now() - startedAtRef.current,
      });
    }
    postRunRef.current = false;
    signatureRef.current = thisRun;
    startedAtRef.current = Date.now();
    setElapsed(0);
    setPhase("working");
    setErrorText("");
    setErrorCode("");
    setErrorDetail("");
    setResultUrl("");
    setResultDims("");
    setCaption("");
    setRemaining(null);
    setShowWait(false);
    revealedRef.current = false;
    setSplit(50);
    beginProgress();
    const abort = new AbortController();
    abortRef.current = abort;
    const kill = window.setTimeout(() => abort.abort(), RUN_CAP_MS);
    const form = new FormData();
    form.append("personfile", personFile as File);
    if (garFile) form.append("garfile", garFile);
    if (prompt.trim()) form.append("prompt", prompt.trim());
    if (preset) form.append("outfitpreset", preset);
    form.append("keepfile", keepFile ? "1" : "0");
    form.append("sc", String(sc));
    form.append("vy", String(vy));
    form.append("op", String(op));
    try {
      const res = await fetch("/api/generate", { method: "POST", body: form, signal: abort.signal, credentials: "same-origin" });
      const data: { status?: string; result_url?: string; remaining?: number; error?: string } = await res.json().catch(() => ({}));
      clearTimers();
      window.clearTimeout(kill);
      if (res.ok && data?.status === "done" && data?.result_url) {
        setProgress(100);
        setStage(3);
        setResultUrl(data.result_url);
        setCaption(
          garFile
            ? s.tool.resultGarmentCaption
            : prompt.trim()
              ? fill(s.tool.resultPromptCaption, { prompt: prompt.trim() })
              : fill(s.tool.resultPresetCaption, { preset: s.tool.presets[preset as keyof typeof s.tool.presets] ?? preset }),
        );
        setRemaining(typeof data.remaining === "number" ? data.remaining : null);
        const img = new Image();
        img.onload = () => setResultDims(`${img.naturalWidth}×${img.naturalHeight}`);
        img.src = data.result_url;
        setPhase("done");
      } else {
        setErrorText(mapError(data?.error));
        setPhase("error");
      }
    } catch {
      window.clearTimeout(kill);
      clearTimers();
      setErrorText(mapError(abort.signal.aborted ? "timeout" : "network"));
      setPhase("error");
    }
  };

  const sliderRow = (id: "sc" | "vy" | "op", label: string, hint: string, min: number, max: number, value: number, set: (n: number) => void): ReactNode => (
    <Field key={id} label={label} htmlFor={id} value={<output className="cs-slider-out">{value}</output>}>
      <input id={id} name={id} type="range" min={min} max={max} value={value} onChange={(event) => set(Number(event.target.value))} aria-describedby={`${id}-hint`} />
      <span className="cs-hint" id={`${id}-hint`}>{hint}</span>
    </Field>
  );

  const input = (
    <div className="cs-inputs">
      <div className="cs-field">
        <span className="cs-field-label" id="person-label">{s.tool.photoLabel}</span>
        <div
          className="cs-drop-wrap"
          onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragOver(false);
            onPersonPicked(event.dataTransfer.files);
          }}
        >
          <Dropzone
            over={dragOver}
            file={
              <input
                id="personfile-input"
                className="ss-file-input"
                type="file"
                name="personfile"
                data-tool-input="personfile"
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => onPersonPicked(event.target.files)}
              />
            }
            choose={personFile ? s.tool.changePhoto : s.tool.choosePhoto}
          >
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="5" width="18" height="14" rx="3" />
              <circle cx="9" cy="10" r="1.8" />
              <path d="m3 17 5-5 4 4 3-3 6 6" />
            </svg>
            <span className="cs-drop-text">{s.tool.dropText}</span>
            {personUrl ? <img className="cs-drop-thumb" src={personUrl} alt="The photo you chose, ready for the swap" /> : null}
            <span className="cs-hint">{personFile ? personFile.name : s.tool.photoHint}</span>
          </Dropzone>
        </div>
      </div>

      <div className="cs-field">
        <span className="cs-field-label" id="outfitpreset-label">{s.tool.presetsLabel}</span>
        <div role="radiogroup" aria-labelledby="outfitpreset-label" data-tool-input="outfitpreset" className="cs-presets">
          {PRESET_GROUPS.map(({ group, keys }) => (
            <div key={group} className="cs-preset-group">
              <p className="cs-group-label" id={`preset-group-${group}`}>{s.tool.presetGroups[group]}</p>
              <div className="cs-preset-row">
                {keys.map((key) => (
                  <label key={key} className={preset === key ? "cs-preset cs-preset-on" : "cs-preset"}>
                    <input
                      className="cs-preset-input"
                      type="radio"
                      name="outfitpreset"
                      value={key}
                      checked={preset === key}
                      onChange={() => setPreset(key)}
                    />
                    {s.tool.presets[key]}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="capability-actions">
      <PrimaryAction
        className="primary"
        data-jtbd-action="generate-swap"
        hint={ready || working ? undefined : s.tool.notReadyToast}
        aria-disabled={ready || working ? undefined : "true"}
        aria-busy={working || undefined}
        onClick={run}
      >
        {working ? s.tool.primaryWorking : phase === "done" ? s.tool.primaryAgain : ready ? s.tool.primaryReady : s.tool.primaryNotReady}
      </PrimaryAction>
      </div>

      {working ? (
        <div className="cs-progress">
          <div className="cs-progress-head">
            <span className="cs-stage">{s.tool.stages[stage]}</span>
            <span className="cs-progress-pct">{Math.round(progress)}%</span>
          </div>
          <div className="cs-bar" role="progressbar" aria-label={s.tool.workingTitle} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
            <div className="cs-bar-fill" style={{ width: `${progress}%` }} />
          </div>
          <ol className="cs-chips">
            {s.tool.stages.map((label, index) => (
              <li key={label} className="cs-chip" aria-current={index === stage ? "step" : undefined}>{label}</li>
            ))}
          </ol>
          <p className="cs-hint">{s.tool.workingMeta}{elapsed >= 20 ? ` (${elapsed}s)` : ""}</p>
          {showWait ? (
            <div className="ss-wait-note" data-shipsite-wait-offer="waitlist">
              <p><strong>{s.tool.waitOfferTitle}:</strong> {s.tool.waitOffer}</p>
              <button type="button" className="cs-wait-dismiss" onClick={() => setShowWait(false)}>{s.tool.waitDismiss}</button>
            </div>
          ) : null}
        </div>
      ) : null}

      {phase === "error" ? (
        <div className="cs-error" role="alert">
          <p className="cs-error-title">{s.tool.errorTitle}</p>
          <p>{errorText}</p>
          {errorDetail ? <p className="cs-hint">{errorDetail}</p> : null}
        </div>
      ) : null}

    </div>
  );

  const mirror = (
    <div className="cs-mirror" data-tool-output={phase === "done" ? "result" : undefined}>
      {phase === "done" && resultUrl ? (
        <>
          <div className="mirror-frame cs-mirror-frame">
            <div className="cs-compare">
              {personUrl ? <img className="cs-compare-img" src={personUrl} alt="Your original photo" /> : null}
              <img className="cs-compare-img cs-compare-after" src={resultUrl} alt="Your photo with the new outfit" style={{ clipPath: `inset(0 0 0 ${split}%)` }} />
              <span className="cs-compare-handle" style={{ left: `${split}%` }} aria-hidden="true" />
              <span className="cs-compare-tag">{s.tool.compareBefore}</span>
              <span className="cs-compare-tag cs-compare-tag-after">{s.tool.compareAfter}</span>
            </div>
          </div>
          <label className="cs-compare-row">
            <span className="cs-field-label">{s.tool.compareLabel}</span>
            <input type="range" min={0} max={100} value={split} onChange={(event) => setSplit(Number(event.target.value))} aria-label={s.tool.compareLabel} />
            <output className="cs-slider-out">{fill(s.tool.compareReadout, { before: String(split), after: String(100 - split) })}</output>
          </label>
          <div className="cs-result-meta">
            {caption ? <p className="cs-caption">{caption}{resultDims ? <span className="cs-dims"> · {resultDims}</span> : null}</p> : null}
            {remaining !== null ? (
              <p className="cs-remaining">
                {remaining === 0 ? s.tool.remainingAfter.zero : remaining === 1 ? s.tool.remainingAfter.one : fill(s.tool.remainingAfter.many, { n: String(remaining) })}
              </p>
            ) : null}
            <div className="cs-result-actions">
              <a className="ss-secondary" href={resultUrl} download data-shipsite-export="png" onClick={() => reportJob("download", "success", { fmt: "png" })}>
                {s.tool.download}
              </a>
              <button type="button" className="ss-choose" onClick={reset}>{s.tool.startOver}</button>
            </div>
          </div>
        </>
      ) : (
        <div className="cs-mirror-empty">
          <svg width="54" height="54" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3.2a2.1 2.1 0 1 1 2.1 2.1c-.8.3-2.1 1-2.1 2.6v.9" />
            <path d="M12 8.8 3.1 14.9c-1 .7-.5 2.3.7 2.3h16.4c1.2 0 1.7-1.6.7-2.3L12 8.8Z" />
          </svg>
          <p className="cs-mirror-title">{s.tool.mirrorTitle}</p>
          <p className="cs-mirror-empty-text">{working ? s.tool.workingTitle : ready ? s.tool.mirrorEmpty : s.tool.primaryNotReady}</p>
        </div>
      )}
    </div>
  );

  // The custom-outfit inputs sit with the sliders behind "More options": the
  // first screen shows the decisions that matter — photo, preset, run.
  const custom = (
    <div className="cs-custom">
      <div className="cs-field" aria-describedby="custom-group">
        <p className="cs-group-label" id="custom-group">{s.tool.customGroupLabel}</p>
        <div className="cs-garment-row">
          <label className="ss-file cs-preset cs-preset-garment">
            <input
              className="ss-file-input"
              type="file"
              name="garfile"
              data-tool-input="garfile"
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) => onGarmentPicked(event.target.files)}
            />
            {garFile ? s.tool.changeGarment : s.tool.garmentLabel}
          </label>
          {garUrl ? <img className="cs-drop-thumb" src={garUrl} alt="The garment image you chose" /> : null}
          {garFile ? <span className="cs-hint">{garFile.name}</span> : <span className="cs-hint">{s.tool.garmentHint}</span>}
        </div>
      </div>

      <div className="cs-field">
        <label className="cs-field-label" htmlFor="prompt">{s.tool.promptLabel}</label>
        <textarea id="prompt" name="prompt" rows={2} placeholder={s.tool.promptPlaceholder} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
        <span className="cs-hint">{s.tool.promptHint}</span>
      </div>
    </div>
  );

  // The copy toggle, sliders and custom-outfit inputs all sit behind
  // "More options": the first screen shows only the photo dropzone, the
  // eight preset chips and the swap button.
  const sliders = (
    <div className="cs-sliders">
      <label className="cs-switch">
        <input type="checkbox" name="keepfile" checked={keepFile} onChange={(event) => setKeepFile(event.target.checked)} />
        <span className="cs-switch-text">{s.tool.keepFileLabel}</span>
      </label>
      {sliderRow("sc", s.tool.sliders.sc.label, s.tool.sliders.sc.hint, 30, 160, sc, setSc)}
      {sliderRow("vy", s.tool.sliders.vy.label, s.tool.sliders.vy.hint, 10, 90, vy, setVy)}
      {sliderRow("op", s.tool.sliders.op.label, s.tool.sliders.op.hint, 40, 100, op, setOp)}
      {custom}
    </div>
  );

  return (
    <div data-capability="clothes-swap" data-operation="swap" data-state={state}>
      <ToolFrame id="swap" label={s.tool.regionLabel} state={state} error={phase === "error" ? errorCode || "error" : undefined} input={input} result={mirror} options={sliders} optionsLabel={s.tool.moreOptions} />
    </div>
  );
}
