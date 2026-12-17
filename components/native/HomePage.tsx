// The home page: the tool first, exactly the comp's first screen (one compact
// line as the tool's title, the working tool, one line under it), then the
// approved sections in content/home.json's order, the closing back to the
// tool, and the FAQ. Every word below the tool is the approved copy.
import { Closing, Faq, inline, Points, Section } from "../Layout";
import type { Point } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { PLAN_PRICING } from "../../backend/pricing.mjs";
import type { PaywallOffer } from "../Paywall";
import { SwapTool } from "./SwapTool";
import { AllowanceTable, DeviceCloudTable } from "./HomeFigures";
import type { NativeRouteProps } from "./registry";
import { pageUpdatedAt } from "../../lib/content";

// The entry offer — the pack, the lowest-friction paid way in the pricing
// contract gives. Built once here from the contract's own numbers; the tool's
// Paywall cards render it, never a price of their own.
const packOffer: PaywallOffer = {
  id: "pack-entry",
  tierId: "pack",
  button: `Get ${PLAN_PRICING.pack.generations} cloud swaps — $${PLAN_PRICING.pack.once.toFixed(2)}`,
  terms: null,
  href: "/api/pay/checkout?plan=pack",
};

export function HomePage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const closing = sections.find((section) => section.id === "swap-now") ?? sections[sections.length - 1];
  const flow = sections.filter((section) => section !== closing);
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        {/* The hero, reworked to the competitor benchmark (owner brief
            orq_r19d1fcb18): H1 and the result-style subtitle, then the upload
            tool straight away (aiclothswap.com puts the tool on the first
            screen with nothing long before it). The trust points and the
            audience line sit under the tool with the intro — the competitor
            places its trust line there too, and the first screen then carries
            only the heading and one subtitle of explanation. */}
        <section id="swap-tool" aria-labelledby="swap-tool-title" className="ss-hero ss-lines cs-hero">
          <div className="ss-hero-head">
            {/* The competitor's freshness badge sits directly above the H1,
                before any word of the pitch. */}
            {content.heroBadge ? <p className="cs-hero-badge">{content.heroBadge}</p> : null}
            <h1 id="swap-tool-title">{content.h1}</h1>
            <p className="cs-hero-sub">{content.heroSubtitle}</p>
          </div>
          <div className="ss-hero-tool">
            {/* No checkout control while the site launches free first: with
                publicSalesAllowed false the paywall cards stay off entirely
                (nothing to buy today); flipping the config flag brings the
                cards and their checkout back with no other change. */}
            <SwapTool strings={s} offer={config.publicSalesAllowed === false ? null : packOffer} />
          </div>
          <div className="ss-hero-intro">
            <p>{inline(content.heroText)}</p>
            {/* The trust points and the audience line, moved under the tool
                (post-launch item 1: nothing long above the tool's bottom). */}
            <ul className="cs-trust cs-trust-hero">
              <li>Free and unlimited on your device — no account</li>
              <li>Your photo never leaves your browser</li>
              <li>Full-resolution PNG downloads, no watermark</li>
            </ul>
            <p className="cs-hero-audience">{content.heroAudience}</p>
          </div>
        </section>
        {flow.map((section) => {
          const items: Point[] = (section.steps ?? section.items ?? []).map((item, index) => ({
            key: `${section.id}-${index}`,
            title: item.title,
            text: item.body,
          }));
          return (
            <Section key={section.id} id={section.id} title={section.title} lead={section.body}>
              {items.length ? <Points items={items} ordered={Boolean(section.steps)} /> : null}
              {section.id === "free-and-cloud" ? <DeviceCloudTable /> : null}
            </Section>
          );
        })}
        <p className="cs-checked cs-related">
          Already have a photo? Copy one of the <a href="/prompts/">AI clothes swap prompts</a> and paste it into the tool above.
        </p>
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
