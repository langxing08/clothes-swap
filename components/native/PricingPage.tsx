// The pricing page as the approved drawing draws it: the buyers' board first
// (Free, Starter, Pro, 60 Swap Pack — the monthly/yearly switch swaps Starter's
// and Pro's figures in place), then the comparison table with the recommended
// rows tinted, the checkout trust strip and the FAQ. The card builder below
// splits each plan's approved copy across name, price, terms and features
// without changing a word; the tier ids in the checkout branch are the
// contract's, and while public sales are paused no checkout control renders.
import { Fragment, type ReactNode } from "react";

import { Faq, PlanCard, Plans, Section } from "../Layout";
import { uiStringsFor, type UiStrings } from "../../lib/ui-strings";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import type { NativeRouteProps } from "./registry";

type PlanItem = { title: string; body: string };
type PlanRow = { cells?: string[]; recordKey?: string };
type PlanTableData = { caption?: string; columns?: string[]; rows?: PlanRow[]; lastCheckedAt?: string };

/** The body's sentences, whole — every feature line is one of them or a comma of the list sentence. */
function sentences(body: string): string[] {
  return body
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/** The pitch sentence, then the entitlements sentence split at its commas (the period drops off the last bullet). */
function asFeatures(pitch: string, list: string): string[] {
  const items = list
    .replace(/\.$/, "")
    .split(", ")
    .map((part) => part.trim())
    .filter(Boolean);
  return [pitch, ...items];
}

/** The yearly card: "$9.08/mo equivalent — save 9% against monthly, billed $109 yearly." */
function yearlyCard(item: PlanItem, featured: boolean): CardSpec {
  const head = sentences(item.body)[0] ?? "";
  const price = head.match(/\$\d[\d.]*/)?.[0] ?? "";
  const period = head.includes("/mo equivalent") ? "/mo equivalent" : "";
  const terms = head.split(" — ")[1] ?? "";
  const features = (head.split(":")[0] ?? "")
    .split(", ")
    .map((part) => part.trim())
    .filter(Boolean);
  return { price, period, terms, features, billing: "year", featured };
}

type CardSpec = {
  price: ReactNode;
  period?: ReactNode;
  terms?: ReactNode;
  features?: string[];
  billing?: "month" | "year";
  featured?: boolean;
  action?: ReactNode;
};

/** One plan card's figure and bullets, split out of that plan's own approved words. */
function cardFor(item: PlanItem, s: UiStrings, selling: boolean): CardSpec {
  const lines = sentences(item.body);
  switch (item.title) {
    case "Free":
      return { price: "$0", period: "/mo", features: lines, action: <a className="ss-secondary" href="/">{ctaLabel("Start free", item, s)}</a> };
    case "Starter": {
      // "$4.99 for your first month — new customers only, then $9.99/mo, cancel anytime."
      const parts = (lines[1] ?? "").split(", ");
      return {
        price: parts[0]?.match(/\$\d[\d.]*/)?.[0] ?? "",
        period: <s>{(parts[1] ?? "").replace(/^then /, "")}</s>,
        terms: parts.slice(1).join(", "),
        features: asFeatures(lines[0] ?? "", lines[2] ?? ""),
        billing: "month",
        featured: true,
        action: selling ? checkoutAction("starter", "starter-intro", true, s) : undefined,
      };
    }
    case "Starter, billed yearly":
      return { ...yearlyCard(item, true), action: selling ? checkoutAction("starter-annual", undefined, true, s) : undefined };
    case "Pro": {
      const parts = (lines[1] ?? "").split(", ");
      return {
        price: parts[0]?.match(/\$\d[\d.]*/)?.[0] ?? "",
        period: "/mo",
        terms: parts.slice(1).join(", "),
        features: asFeatures(lines[0] ?? "", lines[2] ?? ""),
        billing: "month",
        action: selling ? checkoutAction("pro", undefined, false, s) : undefined,
      };
    }
    case "Pro, billed yearly":
      return { ...yearlyCard(item, false), action: selling ? checkoutAction("pro-annual", undefined, false, s) : undefined };
    case "60 Swap Pack": {
      const pack = asFeatures(lines[0] ?? "", lines[1] ?? "");
      return {
        price: (lines[0] ?? "").match(/\$\d[\d.]*/)?.[0] ?? "",
        period: "once",
        features: pack,
        action: selling ? checkoutAction("pack-60", undefined, false, s) : undefined,
      };
    }
    default: {
      // An item the builder does not know: its sentences whole, its figure if the body carries one.
      const price = item.body.match(/\$\d[\d.]*/)?.[0];
      return { price: price ?? "", features: lines };
    }
  }
}

function ctaLabel(fallback: string, _item: PlanItem, _s: UiStrings): string {
  return fallback;
}

/** The checkout link for one tier — rendered only while public sales are allowed. */
function checkoutAction(tierId: string, offerId: string | undefined, filled: boolean, s: UiStrings): ReactNode {
  return (
    <a
      className={filled ? "ss-primary" : "ss-secondary"}
      href={`/api/pay/checkout?plan=${tierId}`}
      data-shipsite-checkout=""
      data-product={tierId}
      data-shipsite-cta=""
      data-shipsite-moment="page"
      data-shipsite-offer={offerId ?? ""}
    >
      {tierId === "starter" ? s.pricing.getStarter : s.pricing.choosePlan}
    </a>
  );
}

/** The comparison table, its rows grouped Monthly / Yearly / One-time, the recommended rows tinted. */
function PlanTable({ table, s }: { table?: PlanTableData; s: UiStrings }) {
  const columns = table?.columns ?? [];
  const rows = table?.rows ?? [];
  if (!columns.length || !rows.length) return null;
  const groups: { label: string; keys: string[] }[] = [
    { label: s.pricing.groupMonthly, keys: ["free", "starter", "pro"] },
    { label: s.pricing.groupYearly, keys: ["starter-annual", "pro-annual"] },
    { label: s.pricing.groupOneTime, keys: ["pack-60"] },
  ];
  const recommended = (key: string | undefined) => key === "starter" || key === "starter-annual";
  return (
    <figure className="cs-plan-table">
      <div className="ss-scroll">
        <table>
          {table?.caption ? <caption>{table.caption}</caption> : null}
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => {
              const groupRows = rows.filter((row) => group.keys.includes(row.recordKey ?? ""));
              if (!groupRows.length) return null;
              return (
                <Fragment key={group.label}>
                  <tr className="cs-table-group">
                    <th colSpan={columns.length} scope="colgroup">
                      {group.label}
                    </th>
                  </tr>
                  {groupRows.map((row) => (
                    <tr key={row.recordKey} data-featured={recommended(row.recordKey) ? "" : undefined}>
                      {(row.cells ?? []).map((cell, index) =>
                        index === 0 ? (
                          <th key={index} scope="row">
                            {cell}
                          </th>
                        ) : (
                          <td key={index}>{cell}</td>
                        ),
                      )}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {table?.lastCheckedAt ? (
        <figcaption className="cs-checked">
          {s.pricing.factsChecked} <time dateTime={table.lastCheckedAt}>{table.lastCheckedAt}</time>
        </figcaption>
      ) : null}
    </figure>
  );
}

export function PricingPage({ route, content, config }: NativeRouteProps) {
  const s = uiStringsFor();
  const sections = content.sections ?? [];
  const plansSection = sections.find((section) => section.id === "plans");
  const planItems = (plansSection?.items ?? []) as PlanItem[];
  const planTable = (plansSection as unknown as { table?: PlanTableData } | undefined)?.table;
  const trust = sections.find((section) => section.id === "trust");
  const selling = config.publicSalesAllowed === true;
  const getStarter = content.ctas?.find((cta) => cta.label === "Get Starter") ?? content.ctas?.[1];
  const startFree = content.ctas?.find((cta) => cta.label === "Start free") ?? content.ctas?.[0];

  return (
    <>
      <SiteHeader config={config} path={route.path} />
      <main id="main">
        <Section id="top" level={1} title={content.h1} lead={content.heroText}>
          <p className="cs-cta-row">
            {startFree ? (
              <a className="ss-primary" href={startFree.href}>
                {startFree.label}
              </a>
            ) : null}
            {getStarter ? (
              selling ? (
                <a
                  className="ss-secondary"
                  href="/api/pay/checkout?plan=starter"
                  data-shipsite-checkout=""
                  data-product="starter"
                  data-shipsite-cta=""
                  data-shipsite-moment="page"
                  data-shipsite-offer="starter-intro"
                >
                  {getStarter.label}
                </a>
              ) : (
                <a className="ss-secondary" href="#plans">
                  {getStarter.label}
                </a>
              )
            ) : null}
          </p>
        </Section>
        <Section id="plans" title={plansSection?.title} lead={plansSection?.body}>
          <Plans periods={{ month: s.pricing.billingMonthly, year: s.pricing.billingYearly }}>
            {planItems.map((item) => {
              const spec = cardFor(item, s, selling);
              return (
                <PlanCard
                  key={item.title}
                  name={item.title}
                  price={spec.price}
                  period={spec.period}
                  terms={spec.terms}
                  features={spec.features}
                  action={spec.action}
                  featured={spec.featured}
                  billing={spec.billing}
                />
              );
            })}
          </Plans>
          <p className="cs-plans-note">{s.pricing.pausedNote}</p>
          <PlanTable table={planTable} s={s} />
        </Section>
        {trust ? (
          <Section id="trust" title={trust.title}>
            {trust.body}
          </Section>
        ) : null}
        {content.faq?.length ? (
          <Section id="faq" title={s.faqTitle}>
            <Faq items={content.faq.map((entry) => ({ key: entry.question, question: entry.question, answer: entry.answer }))} />
          </Section>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
