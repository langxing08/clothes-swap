"use client";

// The growth keyword page /ai-clothes-changer-online-free/: the approved copy
// in content/ai-clothes-changer-online-free.json rendered as it is, in the
// same family as the prompts and pricing pages, with a light changer above
// the sections. The changer runs the site's own free-lane engine
// (swap-engine) entirely on the visitor's device — preset garments, a
// garment photo, or a written description onto their photo. This page's free
// lane is deliberately smaller than the home tool: one free 720px watermarked
// preview per visitor per day, and no sign-up. There is no client-side
// trial/entitlement primitive to hook (backend/trial-task.mjs is server-side
// settlement only; lib/capabilities.ts registers no contracts), so the daily
// limit is a per-device date in localStorage.
import { useEffect, useRef, useState } from "react";
import { Faq, Points, PrimaryAction, Section } from "../Layout";
import type { Point } from "../Layout";
import { uiStringsFor, type UiStrings } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { track } from "../../lib/shipsite-events";
import type { NativeRouteProps } from "./registry";
import { pageUpdatedAt } from "../../lib/content";
import {
  PRESET_OUTFITS,
  extractReferenceFabric,
  outfitFromDescription,
  runDeviceSwap,
  type OutfitSpec,
} from "./swap-engine";

const PRESET_KEYS = ["dress", "lbd", "trench", "leather", "suit", "blazer", "tshirt", "hoodie"] as const;
const SAMPLE_PERSON = "/examples/sample-person.jpg";
const MODEL_BASE = "/models/";
const FREE_DAY_KEY = "cs-changer-free-day";
// The page's preview cap. The engine's free lane already caps its output to
// a 720px longest side and watermarks it; this keeps the rendered preview at
// that size too.
const PREVIEW_MAX = 720;
const MAX_UPLOAD = 15 * 1024 * 1024;
const MIME_OK = new Set(["image/jpeg", "image/png", "image/webp"]);

type Phase = "empty" | "working" | "done" | "error";
type Source = "preset" | "reference" | "description";

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function checkFile(file: File): "file_too_large" | "unsupported_format" | null {
  if (file.size > MAX_UPLOAD) return "file_too_large";
  if (!MIME_OK.has(file.type)) return "unsupported_format";
  return null;
}

function ChangerTool({ strings: s }: { strings: UiStrings }) {
  const [preset, setPreset] = useState<string>("dress");
  const [description, setDescription] = useState("");
  const [refFile, setRefFile] = useState<File | null>(null);
  const [refUrl, setRefUrl] = useState<string | null>(null);
  const [personFile, setPersonFile] = useState<File | null>(null);
  const [personUrl, setPersonUrl] = useState<string>(SAMPLE_PERSON);
  const [usingSample, setUsingSample] = useState(true);
  const [phase, setPhase] = useState<Phase>("empty");
  const [stage, setStage] = useState(0);
  const [usedDay, setUsedDay] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [result, setResult] = useState<{ url: string; width: number; height: number; name: string } | null>(null);

  const personInputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const descRef = useRef<HTMLTextAreaElement | null>(null);
  const personUrlRef = useRef<string | null>(null);
  const resultUrlRef = useRef<string | null>(null);

  // The stored day is read after mount (localStorage is browser-only), and
  // the description adopts whatever the DOM holds before React attached, so
  // a browser form restore survives hydration (P26).
  useEffect(() => {
    try {
      setUsedDay(window.localStorage.getItem(FREE_DAY_KEY));
    } catch {
      /* private mode — the limit then lives only in this page load */
    }
    const domDesc = descRef.current?.value ?? "";
    if (domDesc !== description) setDescription(domDesc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
    },
    [],
  );

  const working = phase === "working";
  const limitReached = Boolean(usedDay && usedDay === utcDay());
  const stageWord = s.tool.stages[Math.min(stage, s.tool.stages.length - 1)];

  const showFileError = (problem: "file_too_large" | "unsupported_format") => {
    setErrorDetail(problem === "file_too_large" ? s.tool.errorTooLarge : s.tool.errorFileType);
    setPhase("error");
  };

  const pickPerson = (files: FileList | null) => {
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
  };

  const useSample = () => {
    if (personUrlRef.current && !personUrlRef.current.startsWith("/examples/")) {
      URL.revokeObjectURL(personUrlRef.current);
    }
    personUrlRef.current = null;
    setPersonFile(null);
    setPersonUrl(SAMPLE_PERSON);
    setUsingSample(true);
  };

  const pickRef = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const problem = checkFile(file);
    if (problem) {
      showFileError(problem);
      return;
    }
    if (refUrl) URL.revokeObjectURL(refUrl);
    setRefUrl(URL.createObjectURL(file));
    setRefFile(file);
  };

  // The swap: the same on-device engine the home tool runs, with this page's
  // own one-free-preview-a-day guard in front of it. A description wins over
  // a garment photo, which wins over the chosen preset.
  const run = async () => {
    if (working || limitReached) return;
    const descNow = (descRef.current?.value ?? description).trim();
    const activeNow: Source = descNow ? "description" : refFile ? "reference" : "preset";
    const startedAt = Date.now();
    setPhase("working");
    setStage(0);
    setErrorDetail(null);
    let bitmap: ImageBitmap | null = null;
    try {
      let outfit: OutfitSpec;
      if (activeNow === "description") {
        outfit = outfitFromDescription(descNow);
      } else if (activeNow === "reference" && refFile) {
        const refBitmap = await createImageBitmap(refFile);
        const fabric = extractReferenceFabric(refBitmap);
        refBitmap.close();
        outfit = {
          name: "Your garment photo",
          top: fabric,
          bottom: fabric,
          splitY: 0.5,
          extendToLegs: false,
          hemY: 0.62,
          shirtBand: false,
        };
      } else {
        const entry = PRESET_OUTFITS[preset];
        if (!entry) throw new Error("missing_preset");
        outfit = entry.spec;
      }
      if (personFile) {
        bitmap = await createImageBitmap(personFile);
      } else {
        const res = await fetch(SAMPLE_PERSON);
        if (!res.ok) throw new Error("decode");
        bitmap = await createImageBitmap(await res.blob());
      }
      const outcome = await runDeviceSwap({
        bitmap,
        outfit,
        modelBase: MODEL_BASE,
        onProgress: (st) => setStage(Math.min(st, s.tool.stages.length - 1)),
      });
      bitmap.close();
      bitmap = null;
      if (resultUrlRef.current) URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = outcome.url;
      setResult({ url: outcome.url, width: outcome.width, height: outcome.height, name: outfit.name });
      const today = utcDay();
      try {
        window.localStorage.setItem(FREE_DAY_KEY, today);
      } catch {
        /* private mode — the limit still holds for this page load */
      }
      setUsedDay(today);
      setPhase("done");
      track("tool_job", { lane: "device", source: activeNow, ms: Date.now() - startedAt, outcome: "success" });
    } catch {
      if (bitmap) {
        bitmap.close();
        setErrorDetail(s.tool.errorGeneric);
      } else {
        setErrorDetail(s.tool.errorDecode);
      }
      setPhase("error");
      track("tool_job", { lane: "device", source: activeNow, ms: Date.now() - startedAt, outcome: "failure" });
    }
  };

  return (
    <div className="ss-tool">
      <div className="cs-inputs">
        <div className="cs-upload-row">
          <div className="cs-field">
            <label className="cs-field-label" htmlFor="cc-person">{s.tool.photoLabel}</label>
            <img alt={usingSample ? s.tool.sampleAlt : s.tool.photoFieldLabel} className="cs-drop-thumb" src={personUrl} />
            <button className="ss-file ss-secondary" type="button" onClick={() => personInputRef.current?.click()}>
              {personFile ? s.tool.changePhoto : s.tool.choosePhoto}
            </button>
            {personFile ? (
              <button className="ss-choose cs-quiet" type="button" onClick={useSample}>{s.tool.sampleAction}</button>
            ) : null}
            <input
              ref={personInputRef}
              accept="image/jpeg,image/png,image/webp"
              className="ss-file-input"
              id="cc-person"
              name="personphoto"
              tabIndex={-1}
              type="file"
              onChange={(e) => pickPerson(e.target.files)}
            />
            <span className="cs-hint">{usingSample ? s.tool.sampleLoaded : personFile?.name}</span>
            <span className="cs-hint">A full-body photo works best. It never leaves your device.</span>
          </div>
          <div className="cs-field">
            <label className="cs-field-label" htmlFor="cc-ref">{s.tool.referenceLabel}</label>
            {refUrl ? <img alt={s.tool.referenceAlt} className="cs-drop-thumb" src={refUrl} /> : null}
            <button className="ss-file ss-secondary" type="button" onClick={() => refInputRef.current?.click()}>
              {refFile ? s.tool.changeReference : s.tool.chooseReference}
            </button>
            <input
              ref={refInputRef}
              accept="image/jpeg,image/png,image/webp"
              className="ss-file-input"
              id="cc-ref"
              name="garmentphoto"
              tabIndex={-1}
              type="file"
              onChange={(e) => pickRef(e.target.files)}
            />
            <span className="cs-hint">{refFile ? refFile.name : s.tool.referenceHint}</span>
          </div>
        </div>
        <div className="cs-field">
          <span className="cs-field-label" id="cc-preset-label">{s.tool.presetLabel}</span>
          <div aria-labelledby="cc-preset-label" className="cs-presets" role="group">
            {PRESET_KEYS.map((key) => (
              <button
                aria-pressed={preset === key}
                className={`cs-preset${preset === key ? " cs-preset-on" : ""}`}
                key={key}
                type="button"
                onClick={() => setPreset(key)}
              >
                {PRESET_OUTFITS[key]?.label ?? key}
              </button>
            ))}
          </div>
          <span aria-live="polite" className="cs-hint">
            {s.tool.presetHints[preset as keyof typeof s.tool.presetHints]}
          </span>
          <span className="cs-hint">A garment photo or a written description below runs instead of the preset.</span>
        </div>
        <div className="cs-field">
          <label className="cs-field-label" htmlFor="cc-desc">{s.tool.descriptionLabel}</label>
          <textarea
            ref={descRef}
            className="cs-textarea"
            defaultValue=""
            id="cc-desc"
            name="outfitdescription"
            placeholder={s.tool.descriptionPlaceholder}
            rows={2}
            onChange={(e) => setDescription(e.target.value)}
          />
          <span className="cs-hint">{s.tool.descriptionHint}</span>
        </div>
        <PrimaryAction
          className="cs-run"
          hint={
            limitReached
              ? "That was today's one free preview — it resets tomorrow."
              : "No sign-up. The swap runs on your device and your photo never leaves the browser."
          }
          onClick={() => void run()}
        >
          {working ? <span aria-hidden="true" className="cs-spin cs-spin-run" /> : null}
          {working ? "Working…" : limitReached ? "Free preview used today" : "Try it"}
        </PrimaryAction>
        {working ? (
          <p className="cs-status" role="status">
            <span aria-hidden="true" className="cs-spin" />
            Running on your device — your photo never leaves the browser.
            <span className="cs-hint"> {stageWord}</span>
          </p>
        ) : null}
        {phase === "error" && errorDetail ? (
          <div className="cs-error" role="alert">
            <p className="cs-error-title">{s.tool.errorTitle}</p>
            <p className="cs-hint">{errorDetail}</p>
            {!limitReached ? (
              <button className="ss-secondary" type="button" onClick={() => void run()}>
                Try again
              </button>
            ) : null}
          </div>
        ) : null}
        {result ? (
          <figure>
            {/* The engine's free lane already caps the output to a 720px
                longest side and watermarks it; the cap below keeps the
                rendered preview at that size too. */}
            <img
              alt={`${result.name} — free 720px preview`}
              className="cs-result-img"
              height={result.height}
              src={result.url}
              style={{ maxWidth: `min(100%, ${PREVIEW_MAX}px)`, height: "auto" }}
              width={result.width}
            />
            <figcaption className="cs-caption">
              Free preview: {result.width}×{result.height}px, watermarked — nothing was uploaded.
            </figcaption>
            <div className="cs-result-actions">
              <a
                className="ss-primary"
                download="clothes-changer-preview.png"
                href={result.url}
                onClick={() =>
                  track("tool_job", { next: "download", outcome: "success", fmt: "png", lane: "device" })
                }
              >
                {s.tool.download}
              </a>
            </div>
          </figure>
        ) : null}
        {limitReached && !working ? (
          <p className="cs-hint" id="cc-limit" role="status">
            One free swap a day on this page. Want another now? The <a href="/#swap-tool">home tool</a> runs the same on-device swap.
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function ClothesChangerPage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <Section id="top" level={1} title={content.h1} lead={content.heroText}>
          {/* The page's own free-lane terms, before the tool: no sign-up, the
              photo stays on the device, one free 720px preview a day. */}
          <ul className="cs-trust">
            <li>Free on your device — no account</li>
            <li>Your photo never leaves your browser</li>
            <li>One free swap a day · 720px preview</li>
          </ul>
          <ChangerTool strings={s} />
          {cta ? (
            <p>
              <a className="ss-primary" href={cta.href}>{cta.label}</a>
            </p>
          ) : null}
        </Section>
        {sections.map((section) => {
          const entries = section.steps ?? section.items ?? [];
          const items: Point[] = entries.map((item, index) => ({
            key: `${section.id}-${index}`,
            title: item.title,
            text: item.body,
          }));
          return (
            <Section key={section.id} id={section.id} title={section.title}>
              {section.body}
              {items.length ? <Points items={items} ordered={Boolean(section.steps)} /> : null}
            </Section>
          );
        })}
        {content.closingNote ? <Section id="try-it">{content.closingNote}</Section> : null}
        {content.faq?.length ? (
          <Section id="faq" title={content.faqTitle ?? s.faqTitle}>
            <Faq
              items={content.faq.map((entry) => ({
                key: entry.question,
                question: entry.question,
                answer: entry.answer,
              }))}
            />
          </Section>
        ) : null}
        <SiteFooter config={config} updated={pageUpdatedAt(content, config.lastUpdated)} />
      </main>
    </>
  );
}
