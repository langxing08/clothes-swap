// The pricing page: the first screen is the h1, its approved lead and the four
// canon plans as cards side by side — the entry pack highlighted, the cheapest
// way in (the owner's offer decisions) — then the facts line, the comparison
// table and the billing FAQ, in content/pricing.json's own order. Every price
// on the page is the price checkout charges: each paid card's action is that
// tier's own /api/pay/checkout link, so a named plan's button never detours to
// another page and never shows a different number.
import { Faq, Plans, PlanCard, Section } from "../Layout";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { pageUpdatedAt } from "../../lib/content";
import type { NativeRouteProps } from "./registry";
import type { ReactNode } from "react";

type PlanItem = { title?: string; body?: string };
type PricingSection = {
  id?: string;
  title?: string;
  body?: string;
  items?: PlanItem[];
  table?: { columns?: string[]; rows?: { cells?: string[] }[] };
};
type Cta = { label?: string; href?: string; primary?: boolean };

// The canon tier ids checkout charges (backend/pricing.mjs), in the approved
// copy's order. Free has no checkout link; the others buy exactly their card.
const TIERS = ["free", "pack", "pro", "pro-annual"] as const;
type PaidTier = Exclude<(typeof TIERS)[number], "free">;

const BUY_LABEL: Record<PaidTier, string> = {
  pack: "Buy the pack",
  pro: "Get Pro",
  "pro-annual": "Get Pro yearly",
};

/** "$2.99 once" → price "$2.99", period "once"; "$5 / month" → "$5", "/ month". */
function splitPrice(text: string): { price: string; period?: string } {
  const match = /^(\$\d+(?:\.\d{2})?)\s*(once|\/\s*month|\/\s*year)?$/.exec(text.trim());
  if (!match) return { price: text.trim() };
  return { price: match[1], period: match[2]?.replace(/\s+/g, " ") };
}

/** A card's bullet list is its approved copy, split at the sentence ends. */
function sentences(body: string): string[] {
  return body
    .split(/(?<=[.!?])\s+(?=[A-Z$(])/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** The one action a paid card carries: this tier's own checkout, with the funnel tags. */
function checkoutLink(tier: PaidTier, price: string, period?: string): ReactNode {
  const priceText = period && period !== "once" ? `${price} ${period}` : price;
  return (
    <a
      className="ss-primary"
      href={`/api/pay/checkout?plan=${tier}`}
      data-shipsite-checkout
      data-product={tier}
      data-shipsite-cta
      data-shipsite-moment="page"
      data-shipsite-offer={tier}
    >
      {`${BUY_LABEL[tier]} – ${priceText}`}
    </a>
  );
}

export function PricingPage({ route, content, config }: NativeRouteProps) {
  const sections = (content.sections ?? []) as PricingSection[];
  // The plans sit on the first screen, so they render above, not in this map.
  const plansSection = sections.find((section) => Array.isArray(section.items) && section.items.length > 1);
  const planItems = plansSection?.items ?? [];
  const ctas = (content.ctas ?? []) as Cta[];
  const tryCta = ctas.find((cta) => cta.href === "/" || cta.href?.startsWith("/#"));
  const faqItems = (content.faq ?? []).map((item) => ({
    key: item.question,
    question: item.question,
    answer: item.answer,
  }));

  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <Section id="plans" level={1} title={content.h1} lead={content.heroText} className="cs-pricing">
          {tryCta ? (
            <p className="cs-pricing-try">
              <a className="ss-secondary" href={tryCta.href}>{tryCta.label}</a>
            </p>
          ) : null}
          <Plans>
            {planItems.map((item, index) => {
              const tier = TIERS[index] ?? "free";
              const [name = "", priceText = ""] = (item.title ?? "").split(" – ");
              const { price, period } = splitPrice(priceText);
              return (
                <PlanCard
                  key={tier}
                  name={name}
                  price={price}
                  period={period}
                  features={sentences(item.body ?? "")}
                  featured={tier === "pack"}
                  action={
                    tier === "free" ? (
                      <a className="ss-secondary" href="/#swap-tool">Try it free</a>
                    ) : (
                      checkoutLink(tier as PaidTier, price, period)
                    )
                  }
                />
              );
            })}
          </Plans>
        </Section>
        {sections.map((section, index) => {
          if (section === plansSection) return null; // already the first screen
          if (section.table?.rows?.length) {
            const columns = section.table.columns ?? [];
            return (
              <Section key={section.id ?? index} title={section.title} lead={section.body}>
                <table>
                  <thead>
                    <tr>
                      {columns.map((column) => (
                        <th key={column} scope="col">{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {section.table.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {(row.cells ?? []).map((cell, cellIndex) =>
                          cellIndex === 0 ? (
                            <th key={cellIndex} scope="row">{cell}</th>
                          ) : (
                            <td key={cellIndex}>{cell}</td>
                          )
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Section>
            );
          }
          if (section.id === "faq") {
            return (
              <Section key={section.id ?? index} title={section.title} lead={section.body}>
                <Faq items={faqItems} />
              </Section>
            );
          }
          return <Section key={section.id ?? index} title={section.title} lead={section.body} />;
        })}
      </main>
      <SiteFooter config={config} updated={pageUpdatedAt(content, config.lastUpdated)} />
    </>
  );
}

export default PricingPage;
