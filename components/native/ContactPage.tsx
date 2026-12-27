// The contact page: the working form in its panel on the left (it posts to
// this site's own Worker, which stores the message in D1), and beside it the
// guidance sections in content/contact.json's own order — what to write, then
// the limits — and the way back to the tool. The form's words come from
// lib/ui-strings; every other word is the approved copy.
import { Section, inline } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { ContactForm } from "./ContactForm";
import type { NativeRouteProps } from "./registry";
import { pageUpdatedAt } from "../../lib/content";

type ContactItem = { title?: string; body?: string };
type ContactSection = { id?: string; title?: string; body?: string; items?: ContactItem[] };
type Cta = { label?: string; href?: string };

export function ContactPage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor().contact;
  const sections = (content.sections ?? []) as ContactSection[];
  const cta = (content.ctas ?? []) as Cta[];

  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <Section id="contact" level={1} title={content.h1} lead={content.heroText || undefined}>
          <div className="cs-contact-row">
            <div className="cs-contact-form">
              <h2>{s.formTitle}</h2>
              <p className="cs-hint">{s.formLead}</p>
              <ContactForm strings={s} />
            </div>
            <div className="cs-contact-aside">
              {sections.map((section, index) => {
                const items = section.items ?? [];
                return (
                  <div key={section.id ?? index} id={section.id ?? undefined} className={items.length ? undefined : "cs-contact-limits"}>
                    <h2>{section.title}</h2>
                    {section.body ? <p>{inline(section.body)}</p> : null}
                    {items.length ? (
                      <ul className="cs-write-list">
                        {items.map((item, itemIndex) => (
                          <li key={`${section.id ?? index}-${itemIndex}`}>
                            <strong>{item.title}</strong>
                            <span>{inline(item.body)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
          {cta[0] ? (
            <p className="cs-contact-back">
              <a className="ss-primary" href={cta[0].href}>{cta[0].label}</a>
            </p>
          ) : null}
        </Section>
      </main>
      <SiteFooter config={config} updated={pageUpdatedAt(content, config.lastUpdated)} />
    </>
  );
}

export default ContactPage;
