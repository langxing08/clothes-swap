// The home page: the tool first, exactly the comp's first screen (one compact
// line as the tool's title, the working tool, one line under it), then the
// approved sections in content/home.json's order, the closing back to the
// tool, and the FAQ. Every word below the tool is the approved copy.
import { Closing, Faq, HeroTool, inline, Points, Section } from "../Layout";
import type { Point } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { ClothesSwapTool } from "./ClothesSwapTool";
import { HowFigure } from "./HowFigure";
import { AllowanceTable, PrivacyFigure, SwapGlance, UseCaseList } from "./HomeFigures";
import type { NativeRouteProps } from "./registry";
import { pageUpdatedAt } from "../../lib/content";

export function HomePage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const closing = sections.find((section) => section.id === "start-swapping");
  const flow = sections.filter((section) => section.id !== "start-swapping");
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <HeroTool id="swap-tool" title={content.h1} intro={content.heroText}>
          {/* Competitor-style hero head, above the tool: outcome subhead, the
              trust chips and the audience line — all inside the hero. */}
          <div className="cs-hero-head">
            {content.heroSub ? <p className="cs-hero-sub">{content.heroSub}</p> : null}
            <ul className="cs-trust">
              <li>Free to try — one swap a day, no account or sign-up</li>
              <li>Results in under a minute</li>
              <li>Private upload, auto-deleted within 7 days; full-resolution downloads with no watermark</li>
            </ul>
            {content.audienceLine ? <p className="cs-audience">{content.audienceLine}</p> : null}
          </div>
          <ClothesSwapTool strings={s} />
        </HeroTool>
        <p className="cs-smallprint">{inline(s.tool.privacyLine)} {inline(s.tool.allowanceLine)}</p>
        {flow.map((section) => {
          const items: Point[] = (section.steps ?? section.items ?? []).map((item, index) => ({
            key: `${section.id}-${index}`,
            title: item.title,
            text: item.body,
          }));
          return (
            <Section
              key={section.id}
              id={section.id}
              title={section.title}
              lead={section.body}
              band={section.id === "privacy-note" ? true : undefined}
            >
              {section.id === "how-it-works" ? <HowFigure /> : null}
              {items.length ? (
                section.id === "use-cases" ? <UseCaseList items={items} /> : <Points items={items} ordered={Boolean(section.steps)} />
              ) : null}
              {section.id === "how-it-works" ? <SwapGlance /> : null}
              {section.id === "privacy-note" ? <PrivacyFigure /> : null}
            </Section>
          );
        })}
        <p className="cs-checked cs-related">
          Already have a photo? Copy one of the <a href="/prompts/">AI clothes swap prompts</a> and paste it into the tool above.
        </p>
        {content.factsChecked ? (
          <p className="cs-checked">
            {content.factsLabel}{" "}
            <time dateTime={content.factsChecked}>
              {new Date(`${content.factsChecked}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" })}
            </time>
          </p>
        ) : null}
        {content.faq?.length ? (
          <Section id="faq" title={s.faqTitle}>
            <AllowanceTable />
            <Faq items={content.faq.map((entry) => ({ key: entry.question, question: entry.question, answer: entry.answer }))} />
          </Section>
        ) : null}
        {closing ? (
          <Closing
            id={closing.id}
            title={closing.title}
            line={closing.body}
            action={<a className="ss-primary" href="#swap-tool">{cta?.label ?? s.tool.primaryReady}</a>}
          />
        ) : null}
      </main>
      <SiteFooter config={config} updated={pageUpdatedAt(content, config.lastUpdated)} />
    </>
  );
}
