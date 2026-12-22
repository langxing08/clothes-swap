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
import type { NativeRouteProps } from "./registry";
import { pageUpdatedAt } from "../../lib/content";
import { DeviceCloudTable, SwapGlance } from "./HomeFigures";

// The entry offer — Pro's first month at the contract's intro price, the
// lowest-friction paid way in the pricing contract. Built once here from the
// contract's own numbers; the tool's Paywall cards render it, never a price of
// their own.
const introOffer: PaywallOffer = {
  id: "pro-intro",
  tierId: "pro",
  button: `Try the cloud lane — $${PLAN_PRICING.pro.intro.toFixed(2)} first month`,
  terms: `Then $${PLAN_PRICING.pro.monthly} a month · ${PLAN_PRICING.pro.generations} cloud swaps a month · cancel anytime`,
  href: "/api/pay/checkout?plan=pro",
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
            orq_r19d1fcb18): H1, then the upload tool straight away
            (aiclothswap.com puts the tool on the first screen with nothing
            long before it). The subtitle lede sits under the tool with the
            intro (post-launch item 1: the first screen carries at most one
            hint line of explanation above the tool's bottom), together with
            the trust points and the audience line — the competitor places its
            trust line there too. */}
        <section id="swap-tool" aria-labelledby="swap-tool-title" className="ss-hero ss-lines cs-hero">
          <div className="ss-hero-head">
            <h1 id="swap-tool-title">{content.h1}</h1>
            <p className="cs-hint cs-hero-hint">{s.tool.usageHint}</p>
          </div>
          <div className="ss-hero-tool">
            {/* No checkout control while the site launches free first: with
                publicSalesAllowed false the paywall cards stay off entirely
                (nothing to buy today); flipping the config flag brings the
                cards and their checkout back with no other change. */}
            <SwapTool strings={s} offer={config.publicSalesAllowed === false ? null : introOffer} />
          </div>
          <div className="ss-hero-intro">
            {/* The lede, moved under the tool (post-launch item 1: at most
                one hint line of explanation above the tool's bottom; the
                competitor keeps its first screen to H1 + tool). Sentence kept
                word for word from the approved copy. */}
            <p className="cs-hero-sub">{content.heroSubtitle}</p>
            <p>{inline(content.heroText)}</p>
            {/* The trust points and the audience line, moved under the tool
                (post-launch item 1: nothing long above the tool's bottom). */}
            <ul className="cs-trust cs-trust-hero">
              <li>Free on your device — no account</li>
              <li>Your photo never leaves your browser</li>
              <li>Free result: watermarked 720px preview — HD with the paid cloud tiers, which open soon</li>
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
              {/* A visual per screen so no stretch of prose runs without
                  something to land on (post-launch review): the how-it-works
                  steps get the swap-at-a-glance table, the free-and-cloud
                  section the device-versus-cloud table — the section's own
                  facts, drawn as tables (P38: no stock photography). */}
              {section.id === "how-it-works" ? <SwapGlance /> : null}
              {section.id === "free-and-cloud" ? <DeviceCloudTable /> : null}
            </Section>
          );
        })}
        <p className="cs-checked cs-related">
          Already have a photo? Copy one of the <a href="/prompts/">AI clothes swap prompts</a> and paste it into the tool above.
        </p>
        {content.faq?.length ? (
          <Section id="faq" title={s.faqTitle}>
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
