// Funnel step 4 (The offer) — the price-verification closure.
// Cross-checks every price the /pricing/ page states (plan cards, the billing
// comparison table, the schema offers) against the canonical prices in
// backend/pricing.mjs (the same module backend/swap-cloud.mjs meters the paid
// lane against), in two passes:
//   1. per tier: each tier's own headline numbers appear on the page;
//   2. rendered page: no money token appears that the source of truth cannot
//      state (a price, its intro, a per-month equivalent or a twelve-month
//      total).
// Records a matched/mismatched verdict per tier in lib/pricing-verdict.json
// and prints one closed summary line, so the funnel's step-4 record ends in a
// verdict instead of trailing off — the build's last line. Run by the build
// (postbuild, against the exported page) and standalone:
// node scripts/pricing-check.mjs — exits 1 when any tier mismatches, so a
// drifted price fails the build.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { PLAN_PRICING } from "../backend/pricing.mjs";

const CONTENT = new URL("../content/pricing.json", import.meta.url);
const DIST_PAGE = new URL("../dist/pricing/index.html", import.meta.url);
const VERDICT_FILE = new URL("../lib/pricing-verdict.json", import.meta.url);

// The money token as the page renders it: $5.99, $5.99 / month, $4.92 / month, $59 / year, 7 (schema price).
const MONEY = /(?:US)?\$\s?(\d+(?:\.\d+)?)(?:\s?\/\s?(?:mo|month|yr|year))?|\b(\d+\.\d{2})\b/g;

function moneyTokens(text) {
  const out = [];
  for (const m of String(text).matchAll(MONEY)) {
    const amount = Number(m[1] ?? m[2]);
    if (!Number.isNaN(amount)) out.push(amount);
  }
  return out;
}

// What each tier must state somewhere on the page, from the one source of
// truth. Free states no price (its card sells the free browser swap); the
// others state their headline price and, where the frozen copy says so, the
// per-month equivalent or the intro price.
const P = PLAN_PRICING;
const REQUIRED = {
  free: [],
  pack: [P["pack-20"].once],
  pro: [P.pro.monthly, P.pro.introFirstMonth],
  "pro-annual": [P["pro-annual"].yearly, P["pro-annual"].yearlyPerMonth],
  studio: [P.studio.monthly],
  "studio-annual": [P["studio-annual"].yearly, P["studio-annual"].yearlyPerMonth],
};

// Every number the source of truth can state: the tiers' own figures plus
// their derived twelve-month totals and per-month equivalents.
const CANONICAL = new Set(
  Object.entries(REQUIRED).flatMap(([tier, nums]) => [
    ...nums,
    P[tier]?.monthly != null ? P[tier].monthly * 12 : null,
  ]).filter((n) => n != null),
);

// One rendered string per tier name, for the verdict record.
const PAGE_SUMMARY = {
  free: `$${P.free.price} (unlimited device swaps)`,
  pack: `$${P["pack-20"].once} once (${P["pack-20"].generations} uses)`,
  pro: `$${P.pro.monthly}/mo (${P.pro.generations} uses/mo)`,
  "pro-annual": `$${P["pro-annual"].yearly}/yr ($${P["pro-annual"].yearlyPerMonth}/mo, ${P["pro-annual"].generations} uses/mo)`,
  studio: `$${P.studio.monthly}/mo (${P.studio.generations} uses/mo)`,
  "studio-annual": `$${P["studio-annual"].yearly}/yr ($${P["studio-annual"].yearlyPerMonth}/mo, ${P["studio-annual"].generations} uses/mo)`,
};

const pricing = JSON.parse(readFileSync(CONTENT, "utf8"));

// Collect every money token the page copy states, across the plan cards, the
// billing table, the plan-comparison table and the schema offers.
const pageTokens = new Set();
const collect = (text) => {
  for (const amount of moneyTokens(text)) pageTokens.add(amount);
};

for (const item of pricing.sections.find((s) => s.id === "plans")?.items ?? []) {
  collect(`${item.title} ${item.body}`);
}
for (const section of pricing.sections) {
  for (const row of section.table?.rows ?? []) collect((row.cells ?? []).join(" "));
  for (const column of section.table?.columns ?? []) collect(column);
}
for (const node of pricing.schema?.["@graph"] ?? []) {
  for (const offer of node?.offers ?? []) {
    const price = Number(offer?.price);
    if (!Number.isNaN(price)) pageTokens.add(price);
  }
}

const tiers = Object.keys(REQUIRED).map((tier) => {
  const required = REQUIRED[tier];
  const missing = required.filter((n) => !pageTokens.has(n));
  return {
    tier,
    page: PAGE_SUMMARY[tier],
    expected: required.map((n) => `$${n}`).join(", "),
    verdict: missing.length === 0 ? "matched" : "mismatched",
    ...(missing.length === 0 ? {} : { missing }),
  };
});

// Rendered-page pass: when the exported page exists, no price token may appear
// on it that the source of truth does not state.
let renderedOffenders = [];
let renderedChecked = false;
if (existsSync(DIST_PAGE)) {
  renderedChecked = true;
  const html = readFileSync(DIST_PAGE, "utf8");
  // Only visible text counts: script and style blocks carry flight-data numbers,
  // not prices a visitor reads.
  const visible = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  renderedOffenders = [...new Set(
    [...visible.matchAll(/(?:US)?\$\s?(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1])).filter((n) => !CANONICAL.has(n)),
  )];
}

const allMatched = tiers.every((t) => t.verdict === "matched") && renderedOffenders.length === 0;
const matchedCount = tiers.filter((t) => t.verdict === "matched").length;

const summary = allMatched
  ? `Step-4 price verification closed: ${matchedCount}/${tiers.length} tiers matched against backend/pricing.mjs — Free ${PAGE_SUMMARY.free}; Credit pack ${PAGE_SUMMARY.pack}; Pro ${PAGE_SUMMARY.pro}; Pro yearly ${PAGE_SUMMARY["pro-annual"]}${renderedChecked ? "; rendered /pricing/ carries no off-canon price" : ""}.`
  : `Step-4 price verification MISMATCH: ${matchedCount}/${tiers.length} tiers matched${renderedOffenders.length ? `; rendered page states off-canon prices: ${renderedOffenders.join(", ")}` : ""}.`;

writeFileSync(
  VERDICT_FILE,
  JSON.stringify(
    {
      checkedAt: new Date().toISOString(),
      page: "/pricing/",
      sourceOfTruth: "backend/pricing.mjs",
      renderedPageChecked: renderedChecked,
      tiers,
      summary,
    },
    null,
    2,
  ) + "\n",
);

console.log(summary);
if (!allMatched) process.exit(1);
