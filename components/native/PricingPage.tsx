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
};

/** Each plan card's structure: which of the item's own words go beside the price. */
const PLAN_SPECS: Record<
  string,
  { billing?: "month" | "year"; featured?: boolean; struck?: string; termsFromBody?: boolean }
> = {
  Free: {},
  Pro: { billing: "month", featured: true },
  "Pro yearly": { billing: "year", termsFromBody: true },
  Studio: { billing: "month" },
  "Studio yearly": { billing: "year", termsFromBody: true },
  "40 Swap Pack": {},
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
  const table = (comparison as unknown as { table?: ComparisonTable } | undefined)?.table;
  const observedAt = table?.rows?.find((row) => row.observedAt)?.observedAt;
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
              let terms: string | undefined =
                rest && rest !== "/mo" && rest !== "once" ? rest : undefined;
              let features = sentences(item.body);
              if (spec.termsFromBody) {
                const saveAt = item.body.indexOf(", save ");
                if (saveAt !== -1) {
                  features = [`${item.body.slice(0, saveAt)}.`];
                  terms = item.body.slice(saveAt + 2);
                }
              }
              return (
                <PlanCard
                  key={item.title}
                  name={name}
                  price={amount}
                  period={
                    spec.struck ? <s>{spec.struck}</s> : rest === "/mo" ? "/mo" : rest === "once" ? "once" : undefined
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
                    ) : undefined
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
      </main>
      <SiteFooter config={config} updated={pageUpdatedAt(content, config.lastUpdated)} />
    </>
  );
}
