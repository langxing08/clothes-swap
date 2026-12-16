// Funnel step 4 (The offer) — the price-verification closure.
// Cross-checks every price string the /pricing/ page renders (plan cards,
// comparison table, schema offer) against the canonical plan prices in
// backend/pricing.mjs (the same module backend/generate.mjs serves in its 402
// tier card). Records a matched/mismatched verdict per tier in
// lib/pricing-verdict.json and prints one summary line, so the funnel's step-4
// record ends in a verdict instead of trailing off. Run by the build
// (postbuild, against the exported page) and standalone: node scripts/pricing-check.mjs
// Exits 1 when any tier mismatches, so a drifted price fails the build.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { PLAN_PRICING } from "../backend/pricing.mjs";

const CONTENT = new URL("../content/pricing.json", import.meta.url);
const DIST_PAGE = new URL("../dist/pricing/index.html", import.meta.url);
const VERDICT_FILE = new URL("../lib/pricing-verdict.json", import.meta.url);

// The money token as the page renders it: $4, $10/mo, $8.33, $100/yr, 10.00 (schema price).
const MONEY = /(?:US)?\$\s?(\d+(?:\.\d+)?)(?:\s?\/\s?(mo|yr))?|\b(\d+\.\d{2})\b/g;

function moneyTokens(text) {
  const out = [];
  for (const m of String(text).matchAll(MONEY)) {
    const amount = Number(m[1] ?? m[3]);
    if (!Number.isNaN(amount)) out.push({ amount, unit: m[2] ?? null });
  }
  return out;
}

// What each tier is allowed to state, from the one source of truth.
const EXPECTED = {
  free: new Set([PLAN_PRICING.free.price]),
  pro: new Set([PLAN_PRICING.pro.intro, PLAN_PRICING.pro.monthly]),
  "pro-yearly": new Set([PLAN_PRICING.pro.yearlyPerMonth, PLAN_PRICING.pro.yearly]),
  studio: new Set([PLAN_PRICING.studio.monthly]),
  "studio-yearly": new Set([PLAN_PRICING.studio.yearlyPerMonth, PLAN_PRICING.studio.yearly]),
  pack: new Set([PLAN_PRICING.pack.once]),
};

// One rendered string per tier name, for the verdict record.
const PAGE_SUMMARY = {
  free: `$${PLAN_PRICING.free.price}`,
  pro: `$${PLAN_PRICING.pro.intro} first month, then $${PLAN_PRICING.pro.monthly}/mo`,
  "pro-yearly": `$${PLAN_PRICING.pro.yearly}/yr ($${PLAN_PRICING.pro.yearlyPerMonth}/mo)`,
  studio: `$${PLAN_PRICING.studio.monthly}/mo`,
  "studio-yearly": `$${PLAN_PRICING.studio.yearly}/yr ($${PLAN_PRICING.studio.yearlyPerMonth}/mo)`,
  pack: `$${PLAN_PRICING.pack.once} once`,
};

const TIER_OF = (text) => {
  const s = String(text).toLowerCase();
  if (s.includes("studio yearly") || s.includes("studio – yearly") || /studio.*\$220|\$220.*studio/i.test(s)) return "studio-yearly";
  if (s.includes("studio")) return "studio";
  if (s.includes("pro yearly") || /pro.*\$100|\$100.*pro/i.test(s)) return "pro-yearly";
  if (s.includes("pro")) return "pro";
  if (s.includes("swap pack") || s.includes("pack")) return "pack";
  if (s.includes("free")) return "free";
  return null;
};

const pricing = JSON.parse(readFileSync(CONTENT, "utf8"));

// Collect every money token the page renders, attributed to its tier.
const found = { free: [], pro: [], "pro-yearly": [], studio: [], "studio-yearly": [], pack: [] };
let unattributed = [];

for (const item of pricing.sections.find((s) => s.id === "plans")?.items ?? []) {
  const tier = TIER_OF(item.title) ?? TIER_OF(item.body) ?? "free";
  for (const token of moneyTokens(`${item.title} ${item.body}`)) found[tier].push(token.amount);
}
for (const row of pricing.sections.find((s) => s.id === "comparison")?.table?.rows ?? []) {
  // Columns are [Free, Pro, Studio, 40 Swap Pack]; the Yearly option row belongs to the column's tier's yearly.
  const yearlyRow = row.cells[0] === "Yearly option";
  const tierByColumn = ["free", "pro", "studio", "pack"];
  row.cells.slice(1).forEach((cell, i) => {
    const base = tierByColumn[i];
    for (const token of moneyTokens(cell)) {
      if (yearlyRow && token.unit === "yr") {
        if (base === "pro") found["pro-yearly"].push(token.amount);
        else if (base === "studio") found["studio-yearly"].push(token.amount);
      } else if (yearlyRow && token.unit === "mo") {
        // the ($8.33/mo) equivalent inside the yearly cell
        if (base === "pro") found["pro-yearly"].push(token.amount);
        else if (base === "studio") found["studio-yearly"].push(token.amount);
        else found[base].push(token.amount);
      } else {
        found[base].push(token.amount);
      }
    }
  });
}
// The schema Product offer states the Pro price.
for (const node of pricing.schema?.["@graph"] ?? []) {
  const price = Number(node?.offers?.price);
  if (!Number.isNaN(price) && price > 0) found.pro.push(price);
  else if (price === 0) found.free.push(price);
}
// Standalone "–" cells and the monthly-equivalent in the Pro yearly card body carry no tier word but are covered above.

const sameSet = (a, b) => a.length === b.length && new Set(a).size === b.length && a.every((x) => b.includes(x));
const dedup = (xs) => [...new Set(xs)];

const tiers = Object.keys(EXPECTED).map((tier) => {
  const seen = dedup(found[tier]);
  const expected = dedup([...EXPECTED[tier]]);
  const matched = sameSet(seen, expected);
  return {
    tier,
    page: PAGE_SUMMARY[tier],
    expected: expected.map((n) => `$${n}`).join(", "),
    rendered: seen.map((n) => `$${n}`).join(", "),
    verdict: matched ? "matched" : "mismatched",
    ...(matched ? {} : { missing: expected.filter((n) => !seen.includes(n)), unexpected: seen.filter((n) => !expected.includes(n)) }),
  };
});

// Rendered-page pass: when the exported page exists, no price token may appear
// on it that the source of truth does not state.
const canonical = new Set([0, PLAN_PRICING.pro.intro, PLAN_PRICING.pro.monthly, PLAN_PRICING.pro.yearlyPerMonth, PLAN_PRICING.pro.yearly, PLAN_PRICING.studio.monthly, PLAN_PRICING.studio.yearlyPerMonth, PLAN_PRICING.studio.yearly, PLAN_PRICING.pack.once]);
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
  renderedOffenders = dedup(
    [...visible.matchAll(/(?:US)?\$\s?(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1])).filter((n) => !canonical.has(n)),
  );
}

const allMatched = tiers.every((t) => t.verdict === "matched") && renderedOffenders.length === 0;
const matchedCount = tiers.filter((t) => t.verdict === "matched").length;

const summary = allMatched
  ? `Step-4 price verification closed: ${matchedCount}/${tiers.length} tiers matched against backend/pricing.mjs — Free $0; Pro $${PLAN_PRICING.pro.intro} first month then $${PLAN_PRICING.pro.monthly}/mo, $${PLAN_PRICING.pro.yearly}/yr ($${PLAN_PRICING.pro.yearlyPerMonth}/mo); Studio $${PLAN_PRICING.studio.monthly}/mo, $${PLAN_PRICING.studio.yearly}/yr ($${PLAN_PRICING.studio.yearlyPerMonth}/mo); 40 Swap Pack $${PLAN_PRICING.pack.once} once${renderedChecked ? `; rendered /pricing/ carries no off-canon price` : ""}.`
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
