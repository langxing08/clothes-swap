// The prompts guide: the approved words in content/prompts.json, rendered as
// they are, in the same family as the pricing and legal pages — the page's own
// h1 and intro with its one CTA, the approved sections in order (prose first,
// item lists as columns), the heading-less closing invitation (paste a template
// into the home tool), and the page's own questions under "Prompt questions".
import { Faq, Points, Section } from "../Layout";
import type { Point } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import type { NativeRouteProps } from "./registry";
import { pageUpdatedAt } from "../../lib/content";

// The planned wardrobe-rail photo (asset-manifest: /images/outfit-rack.png),
// rendered where the guide's long text-only run needs something to land on.
// It is decoration from the site's own media plan — never a before/after
// example (the owner's rule: no fabricated result images).
function OutfitRackFigure() {
  return (
    <figure className="cs-rack-figure">
      <img
        src="/images/outfit-rack.png"
        alt="Shirts, jackets and a gray hoodie hanging on a clothing rail against a plain wall"
        width={867}
        height={1300}
        loading="lazy"
      />
      <figcaption>
        The wardrobe rail the templates above swap in and out of — the site&apos;s own photo, free to reuse for any purpose.
      </figcaption>
    </figure>
  );
}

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
          // A guide section's ordered steps and a tips section's loose items
          // share the same shape; render whichever the section carries (the
          // how-to's four steps are approved copy and stay visible on the
          // page, per the Article schema note in PageRenderer).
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
              {section.id === "photo-tips" ? <OutfitRackFigure /> : null}
            </Section>
          );
        })}
        {/* The page's own closing invitation (no heading): paste a template
            into the home tool's description box — one invite, not a repeated
            trial section. */}
        {content.closingNote ? <Section id="try-it">{content.closingNote}</Section> : null}
        {/* A path into the tool for guide readers: the free clothes-changer
            page runs the same on-device engine — presets, a garment photo or
            a written description, one free 720px preview a day. */}
        <p className="cs-checked cs-related">
          Want a template on your own photo? The <a href="/ai-clothes-changer-online-free/">AI clothes changer online free</a> runs one free 720px preview a day, right in the browser — no sign-up.
        </p>
        {/* The questions live once, in page.faq — rendered here under the
            shared #faq anchor, with the page's own heading ("Prompt questions")
            instead of the shared home-page one. */}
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
