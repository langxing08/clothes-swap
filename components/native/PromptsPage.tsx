// The prompts guide: the approved words in content/prompts.json, rendered as
// they are, in the same family as the pricing and legal pages — the page's own
// h1 and intro with its one CTA, the approved sections in order (prose first,
// item lists as columns), the FAQ, and the one closing action back to the tool.
import { Closing, Faq, Points, Section } from "../Layout";
import type { Point } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import type { NativeRouteProps } from "./registry";
import { pageUpdatedAt } from "../../lib/content";

export function PromptsPage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <Section id="top" level={1} title={content.h1} lead={content.heroText}>
          {cta ? (
            <p>
              <a className="ss-primary" href={cta.href}>{cta.label}</a>
            </p>
          ) : null}
        </Section>
        {sections.map((section) => {
          const items: Point[] = (section.items ?? []).map((item, index) => ({
            key: `${section.id}-${index}`,
            title: item.title,
            text: item.body,
          }));
          return (
            <Section key={section.id} id={section.id} title={section.title}>
              {section.body}
              {items.length ? <Points items={items} /> : null}
            </Section>
          );
        })}
        {content.faq?.length ? (
          <Section id="faq" title={s.faqTitle}>
            <Faq items={content.faq.map((entry) => ({ key: entry.question, question: entry.question, answer: entry.answer }))} />
          </Section>
        ) : null}
        <Closing
          id="back-to-the-tool"
          title={s.legal.backTitle}
          line={s.legal.backLine}
          action={<a className="ss-primary" href="/">{s.legal.backAction}</a>}
        />
      </main>
      <SiteFooter config={config} updated={pageUpdatedAt(content, config.lastUpdated)} />
    </>
  );
}
