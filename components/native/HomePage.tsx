// The home page, from the approved drawing: the tool first (the h1 line above,
// the swap tool on the feature line, the short answer under it — HeroTool),
// then the approved sections in content/home.json's own order — how and
// privacy side by side in the 7/5 row, the questions, and the closing band
// back to the tool. Every word is the content file's; nothing here hardcodes
// copy, and no pricing or offer data reaches this page.
import { Closing, Faq, HeroTool, Points, Section } from "../Layout";
import type { Point } from "../Layout";
import { SwapTool } from "./SwapTool";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { pageUpdatedAt } from "../../lib/content";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";
import type { ReactNode } from "react";

type HomeItem = { title?: string; body?: string };
type HomeSection = { id?: string; title?: string; body?: string; steps?: HomeItem[]; items?: HomeItem[] };
type Cta = { label?: string; href?: string; primary?: boolean };

export function HomePage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor(config.language);
  const sections = (content.sections ?? []) as HomeSection[];
  const faqSection = sections.find((section) => section.id === "faq");
  // The closing is the page's last section: one action, the tool's own verb,
  // linking back to #swap-tool.
  const closing = sections.length ? sections[sections.length - 1] : undefined;
  const body = closing ? sections.slice(0, -1) : sections;
  const ctas = (content.ctas ?? []) as Cta[];

  const toPoint = (item: HomeItem, index: number): Point => ({
    key: item.title ?? `p-${index}`,
    title: item.title,
    text: item.body,
  });

  const consumed = new Set<number>();
  const renderSection = (section: HomeSection, index: number): ReactNode => {
    // The how | privacy row: a steps section pairs with the items section
    // that follows it, on the kit's own 7/5 grid. The paired section is
    // rendered here and marked consumed so the loop does not paint it twice
    // (the duplicate gave the page two sections under one id).
    const next = body[index + 1];
    if (consumed.has(index)) return null;
    if (section.steps?.length && next?.items?.length && !next.steps) {
      consumed.add(index + 1);
      return (
        <div className="cs-home-row" key={section.id ?? `row-${index}`}>
          <Section id={section.id} title={section.title} lead={section.body}>
            <Points items={section.steps.map(toPoint)} ordered />
          </Section>
          <Section id={next.id} title={next.title} lead={next.body}>
            <Points items={next.items.map(toPoint)} />
          </Section>
        </div>
      );
    }
    if (section.steps?.length || section.items?.length) {
      return (
        <Section key={section.id ?? index} id={section.id} title={section.title} lead={section.body}>
          <Points
            items={(section.steps ?? section.items ?? []).map(toPoint)}
            ordered={Boolean(section.steps)}
          />
        </Section>
      );
    }
    if (section === faqSection) {
      return (
        <Section key={section.id ?? index} id={section.id} title={section.title} lead={section.body}>
          <Faq
            items={(content.faq ?? []).map((item) => ({
              key: item.question,
              question: item.question,
              answer: item.answer,
            }))}
          />
        </Section>
      );
    }
    return <Section key={section.id ?? index} id={section.id} title={section.title} lead={section.body} />;
  };

  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <HeroTool id="swap-tool" title={content.h1} intro={content.heroText}>
          <SwapTool strings={{ tool: s.tool }} />
        </HeroTool>
        {body.map(renderSection)}
        {closing ? (
          <Closing
            id={closing.id}
            title={closing.title}
            line={closing.body}
            action={
              <>
                <a className="ss-primary" href="#swap-tool">
                  {ctas[0]?.label ?? s.tool.primaryReady}
                </a>
                {ctas[1] ? (
                  <a className="ss-choose" href={ctas[1].href}>{ctas[1].label}</a>
                ) : null}
              </>
            }
          />
        ) : null}
      </main>
      <SiteFooter config={config} updated={pageUpdatedAt(content, config.lastUpdated)} />
    </>
  );
}

export default HomePage;
