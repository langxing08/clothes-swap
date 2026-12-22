// The contact page: the working form in its panel on the left (it posts to
// this site's own Worker, which stores the message in D1), the guidance for
// what to write beside it on the right, and the way back to the tool. The
// form's words come from lib/ui-strings; every other word is the approved
// copy in content/contact.json, mapped in its array order.
import { Section, inline } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { ContactForm } from "./ContactForm";
import type { NativeRouteProps } from "./registry";
import { pageUpdatedAt } from "../../lib/content";

export function ContactPage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const byId = (id: string) => sections.find((section) => section.id === id);
  const whatToWrite = byId("what-to-write");
  const whatToInclude = byId("what-to-include");
  const limits = byId("limits");
  const cannotHelp = byId("what-we-cannot-help");
  const cta = content.ctas?.[0];

  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <Section id="contact" level={1} title={content.h1} lead={content.heroText}>
          <div className="cs-contact-row">
            <div className="cs-contact-form">
              <h2>{s.contact.formTitle}</h2>
              <p className="cs-hint">{s.contact.formLead}</p>
              <p className="cs-hint">
                {s.contact.directEmailLead}{" "}
                <a href={`mailto:${s.contact.directEmail}`}>{s.contact.directEmail}</a>{" "}
                {s.contact.directEmailTail}
              </p>
              <ContactForm strings={s.contact} />
            </div>
            <div className="cs-contact-aside">
              {whatToWrite ? (
                <div id="what-to-write">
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
              {whatToInclude ? (
                <div id="what-to-include">
                  <h2>{whatToInclude.title}</h2>
                  <p>{inline(whatToInclude.body)}</p>
                </div>
              ) : null}
              {limits ? (
                <div id="limits" className="cs-contact-limits">
                  <h2>{limits.title}</h2>
                  <p>{inline(limits.body)}</p>
                </div>
              ) : null}
              {cannotHelp ? (
                <div id="what-we-cannot-help">
                  <h2>{cannotHelp.title}</h2>
                  <p>{inline(cannotHelp.body)}</p>
                  {cannotHelp.items?.length ? (
                    <ul className="cs-write-list">
                      {cannotHelp.items.map((item, index) => (
                        <li key={`cannot-help-${index}`}>
                          <strong>{item.title}</strong>
                          <span>{inline(item.body)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
          {cta ? (
            <p className="cs-contact-back">
              <a className="ss-primary" href={cta.href}>
                {cta.label}
              </a>
            </p>
          ) : null}
        </Section>
      </main>
      <SiteFooter config={config} updated={pageUpdatedAt(content, config.lastUpdated)} />
    </>
  );
}
