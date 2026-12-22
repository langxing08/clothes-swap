// The pricing page: the plans with the monthly / yearly switch, the
// comparison table with the recommended column tinted, and the billing
// questions. This launch sells nothing yet (publicSalesAllowed is false in
// the site's config), so no plan carries a checkout button — the Free card
// links to the tool and the paused note says why the paid cards have none.
// Every word on the page is the approved copy in content/pricing.json; the
// card builder only splits each plan's own title and body across its name,
// price, terms and features without changing a word.
import type { ReactNode } from "react";

import { Faq, PlanCard, Plans, Section, inline } from "../Layout";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import type { NativeRouteProps } from "./registry";
import { ResultsCounter } from "./ResultsCounter";
import { pageUpdatedAt } from "../../lib/content";

type PlanItem = { title: string; body: string };
type ComparisonTable = {
  columns?: readonly string[];
  rows?: readonly { label?: string; cells?: readonly string[]; observedAt?: string }[];
  lastCheckedAt?: string;
};

/** Each plan card's structure: which of the item's own words go beside the price. */
const PLAN_SPECS: Record<
  string,
  { billing?: "month" | "year"; featured?: boolean; struck?: string }
> = {
  Free: {},
  // Pro is the entry offer: its intro price is the card's big price and the
  // contract's regular $9 sits struck beside it.
  Pro: { billing: "month", struck: "$9", featured: true },
  "Pro yearly": { billing: "year" },
  Studio: { billing: "month" },
  "Studio yearly": { billing: "year" },
  "40-Swap Pack": {},
};

/** The checkout tier id each paid card's link charges (backend/pricing.mjs). */
const PLAN_IDS: Record<string, string> = {
  "40-Swap Pack": "pack",
  Pro: "pro",
  "Pro yearly": "pro-annual",
  Studio: "studio",
  "Studio yearly": "studio-annual",
};

/** The body's sentences, kept whole, become the card's feature lines. */
const sentences = (text: string): string[] =>
  text.split(/(?<=[.!?])\s+(?=[A-Z“"])/).filter(Boolean);

export function PricingPage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const plans = sections.find((section) => section.id === "plans");
  const comparison = sections.find((section) => section.id === "comparison");
  const faqSection = sections.find((section) => section.id === "faq");
  const trust = sections.find((section) => section.id === "trust");
  const table = (comparison as unknown as { table?: ComparisonTable } | undefined)?.table;
  const observedAt = table?.lastCheckedAt ?? table?.rows?.find((row) => row.observedAt)?.observedAt;
  const observedLabel = observedAt
    ? new Date(`${observedAt}T00:00:00Z`).toLocaleDateString("en-US", {
        timeZone: "UTC",
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : "";
  const startCta = (content.ctas ?? []).find((cta) => cta.href === "/");
  const items = (plans?.items ?? []) as PlanItem[];

  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <Section id="plans" level={1} title={content.h1} lead={content.heroText} className="cs-hero">
          {config.publicSalesAllowed === false ? (
            <p className="cs-paused-note">{s.pricing.pausedNote}</p>
          ) : null}
          <Plans
            periods={{ month: s.pricing.billingMonthly, year: s.pricing.billingYearly }}
            defaultPeriod="month"
          >
            {items.map((item) => {
              const dash = item.title.indexOf(" – ");
              const name = dash === -1 ? item.title : item.title.slice(0, dash);
              const pricePart = dash === -1 ? "" : item.title.slice(dash + 3);
              const amountMatch = pricePart.match(/^\$[\d.]+/);
              const amount = amountMatch ? amountMatch[0] : pricePart;
              const rest = amountMatch ? pricePart.slice(amount.length).trim() : "";
              const spec = PLAN_SPECS[name] ?? {};
              const terms: string | undefined =
                rest && rest !== "/mo" && rest !== "a month" && rest !== "once" ? rest : undefined;
              const features = sentences(item.body);
              return (
                <PlanCard
                  key={item.title}
                  name={name}
                  price={amount}
                  period={
                    spec.struck ? (
                      <s>{spec.struck}</s>
                    ) : rest === "/mo" || rest === "a month" ? (
                      "/mo"
                    ) : rest === "once" ? (
                      "once"
                    ) : undefined
                  }
                  terms={terms}
                  features={features}
                  featured={spec.featured}
                  billing={spec.billing}
                  action={
                    name === "Free" && startCta ? (
                      <a className="ss-secondary" href={startCta.href}>
                        {startCta.label}
                      </a>
                    ) : (
                      // The cloud lane is opening soon (owner decision): each paid card keeps
                      // its own plan's checkout link for the funnel, but nothing is on sale
                      // yet, so the link carries the coming-soon state.
                      <a
                        aria-disabled="true"
                        className="ss-secondary cs-plan-soon"
                        data-product={PLAN_IDS[name] ?? ""}
                        data-shipsite-checkout=""
                        data-shipsite-cta=""
                        data-shipsite-moment="page"
                        data-shipsite-offer={PLAN_IDS[name] ?? ""}
                        href={`/api/pay/checkout?plan=${PLAN_IDS[name] ?? name}`}
                      >
                        {s.pricing.openSoon}
                      </a>
                    )
                  }
                />
              );
            })}
          </Plans>
          {content.refundCancel ? (
            <p className="cs-paused-note">{inline(content.refundCancel)}</p>
          ) : null}
          {content.resultsCount ? (
            <ResultsCounter one={content.resultsCount.one} other={content.resultsCount.other} />
          ) : null}
        </Section>
        {comparison ? (
          <Section id="comparison" title={comparison.title} lead={comparison.body}>
            {table ? (
              <>
                <div className="ss-scroll">
                <table>
                  <thead>
                    <tr>
                      {(table.columns ?? []).map((column, index) => (
                        <th
                          key={column || `col-${index}`}
                          scope="col"
                          className={index === 2 ? "cs-col-featured" : undefined}
                        >
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(table.rows ?? []).map((row, rowIndex) => {
                      // The approved copy keeps the row label in cells[0]; render it as the row heading
                      // so the header's columns (label column first) and each row's cells line up.
                      const cells = row.cells ?? [];
                      return (
                        <tr key={row.label ?? cells[0] ?? rowIndex}>
                          <th scope="row">{row.label ?? cells[0]}</th>
                          {cells.slice(1).map((cell, index) => (
                            <td key={index} className={index === 1 ? "cs-col-featured" : undefined}>
                              {inline(cell)}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                {observedAt ? (
                  <p className="cs-checked">
                    {s.pricing.factsChecked}{" "}
                    <time dateTime={observedAt}>{observedLabel}</time>
                  </p>
                ) : null}
              </>
            ) : null}
          </Section>
        ) : null}
        <Section id="faq" title={faqSection?.title ?? s.faqTitle} lead={faqSection?.body}>
          <Faq
            items={(content.faq ?? []).map((entry) => ({
              key: entry.question,
              question: entry.question,
              answer: entry.answer,
            }))}
          />
        </Section>
        {trust ? (
          <Section id="trust" title={trust.title} lead={trust.body}>
            {trust.items?.length ? (
              <ul className="cs-trust-list">
                {trust.items.map((item, index) => (
                  <li key={`trust-${index}`}>
                    {typeof item === "string" ? item : item.title}
                  </li>
                ))}
              </ul>
            ) : null}
          </Section>
        ) : null}
      </main>
      <SiteFooter config={config} updated={pageUpdatedAt(content, config.lastUpdated)} />
    </>
  );
}
