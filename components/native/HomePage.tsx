// The home page: the tool first, exactly the comp's first screen (one compact
// line as the tool's title, the working tool, one line under it), then the
// approved sections in content/home.json's order, the closing back to the
// tool, and the FAQ. Every word below the tool is the approved copy.
import { Closing, Faq, HeroTool, Points, Section } from "../Layout";
import type { Point } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { ClothesSwapTool } from "./ClothesSwapTool";
import { HowFigure } from "./HowFigure";
import type { NativeRouteProps } from "./registry";

export function HomePage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <HeroTool id="swap-tool" title={content.h1} intro={content.heroText}>
          <ClothesSwapTool strings={s} />
        </HeroTool>
        {sections.map((section) => {
          const items: Point[] = (section.steps ?? section.items ?? []).map((item, index) => ({
            key: `${section.id}-${index}`,
            title: item.title,
            text: item.body,
          }));
          if (section.id === "faq") {
            return (
              <Section key={section.id} id="faq" title={section.title} lead={section.body}>
                {content.faq?.length ? (
                  <Faq items={content.faq.map((entry) => ({ key: entry.question, question: entry.question, answer: entry.answer }))} />
                ) : null}
              </Section>
            );
          }
          if (section.id === "start-swapping") {
            return (
              <Closing
                key={section.id}
                id={section.id}
                title={section.title}
                line={section.body}
                action={<a className="ss-primary" href="#swap-tool">{cta?.label ?? s.tool.primaryReady}</a>}
              />
            );
          }
          return (
            <Section
              key={section.id}
              id={section.id}
              title={section.title}
              lead={section.body}
              band={section.id === "privacy-note" ? true : undefined}
              aside={section.id === "how-it-works" ? <HowFigure /> : undefined}
            >
              {items.length ? <Points items={items} ordered={Boolean(section.steps)} /> : null}
            </Section>
          );
        })}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
