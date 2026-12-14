// The contact page as its role draws it: the working form is the page's
// protagonist, visible at once on the left (it posts to this site's own
// Worker, which keeps the message in D1 and answers in the status line),
// with what to write for each kind of message beside it on the right, and
// the honest close on what the site cannot help with as the quiet band
// under the row. The form's words come from lib/ui-strings as props; every
// other word is the approved copy in content/contact.json, mapped by its
// section ids in the copy's own order.
import { Section, inline } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { ContactForm } from "./ContactForm";
import type { NativeRouteProps } from "./registry";

export function ContactPage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const byId = (id: string) => sections.find((section) => section.id === id);
  const whatToWrite = byId("what-to-write-about");
  const cannotHelp = byId("cannot-help-with");
  const cta = content.ctas?.[0];

  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <Section id="contact" level={1} title={content.h1} lead={content.heroText}>
          {cta ? (
            <p className="cs-contact-cta">
              <a className="ss-secondary" href={cta.href}>
                {cta.label}
              </a>
            </p>
          ) : null}
          <div className="cs-contact-row">
            <div className="cs-contact-form">
              <h2>{s.contact.formTitle}</h2>
              <p className="cs-hint">{s.contact.formLead}</p>
              <ContactForm strings={s.contact} />
            </div>
            <div className="cs-contact-aside">
              {whatToWrite ? (
                <div>
                  <h2>{whatToWrite.title}</h2>
                  <p>{inline(whatToWrite.body)}</p>
                  <ul className="cs-write-list">
                    {(whatToWrite.items ?? []).map((item, index) => (
                      <li key={`what-to-write-${index}`}>
                        <strong>{item.title}</strong>
                        <span>{inline(item.body)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>
        </Section>
        {cannotHelp ? (
          <Section id={cannotHelp.id} title={cannotHelp.title} band>
            {cannotHelp.body}
          </Section>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
