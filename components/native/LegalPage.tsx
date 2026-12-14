// The four legal pages share one composition: the page's own h1 and intro —
// with its actions when the copy carries them (the refund page's two:
// "See plans and prices", "Contact us about a payment") — the approved
// sections in order (prose first, item lists as quiet columns), the FAQ when
// the copy has one, and the one closing action back to the tool.
import { Closing, Faq, Section } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import type { NativeRouteProps } from "./registry";

export function LegalPage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const ctas = content.ctas ?? [];
  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <Section id="top" level={1} title={content.h1} lead={content.heroText}>
          {ctas.length ? (
            <p className="ss-legal-ctas">
              {ctas.map((cta) => (
                <a key={cta.href} className={cta.primary ? "ss-primary" : "ss-secondary"} href={cta.href}>
                  {cta.label}
                </a>
              ))}
            </p>
          ) : null}
        </Section>
        {sections.map((section) => {
          const items: { key: string; title?: string; text?: string }[] = (section.items ?? []).map((item, index) => ({
            key: `${section.id}-${index}`,
            title: item.title,
            text: item.body,
          }));
          return (
            <Section key={section.id} id={section.id} title={section.title}>
              {section.body}
              {items.length ? (
                <ul className="ss-legal-points">
                  {items.map((item) => (
                    <li key={item.key}>
                      {item.title ? <strong>{item.title}</strong> : null}
                      {item.text ? <span>{item.text}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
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
      <SiteFooter config={config} />
    </>
  );
}
