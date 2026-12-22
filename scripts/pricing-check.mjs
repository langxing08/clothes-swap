// Funnel step 4 (The offer) — the price-verification closure.
// Cross-checks every price the /pricing/ page states (plan cards, comparison
// table, schema offer) against the canonical prices in backend/pricing.mjs
// (the same module backend/swap-cloud.mjs meters the paid lane against).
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

// The money token as the page renders it: $9, $2.99, $7.50 / month, $0.225 a swap, 90.00 (schema price).
const MONEY = /(?:US)?\$\s?(\d+(?:\.\d+)?)(?:\s?\/\s?(?:mo|month|yr|year))?|\b(\d+\.\d{2})\b/g;

function moneyTokens(text) {
  const out = [];
  for (const m of String(text).matchAll(MONEY)) {
    const amount = Number(m[1] ?? m[2]);
    if (!Number.isNaN(amount)) out.push({ amount, unit: m[2] ? null : (m[0].match(/(mo|month|yr|year)\)?$/)?.[1] ?? null) });
  }
  return out;
}

// What each tier is allowed to state, from the one source of truth.
const EXPECTED = {
  free: new Set([PLAN_PRICING.free.price]),
  pack: new Set([PLAN_PRICING.pack.once, PLAN_PRICING.pack.perSwap]),
  pro: new Set([PLAN_PRICING.pro.intro, PLAN_PRICING.pro.monthly]),
  "pro-annual": new Set([PLAN_PRICING["pro-annual"].yearlyPerMonth, PLAN_PRICING["pro-annual"].yearly]),
  studio: new Set([PLAN_PRICING.studio.monthly]),
  "studio-annual": new Set([PLAN_PRICING["studio-annual"].yearlyPerMonth, PLAN_PRICING["studio-annual"].yearly]),
};

// One rendered string per tier name, for the verdict record.
const PAGE_SUMMARY = {
  free: `$${PLAN_PRICING.free.price} (device swaps, no use count)`,
  pack: `$${PLAN_PRICING.pack.once} once (${PLAN_PRICING.pack.generations} swaps)`,
  pro: `$${PLAN_PRICING.pro.monthly}/mo, $${PLAN_PRICING.pro.intro} first month (${PLAN_PRICING.pro.generations} swaps/mo)`,
  "pro-annual": `$${PLAN_PRICING["pro-annual"].yearly}/yr ($${PLAN_PRICING["pro-annual"].yearlyPerMonth}/mo, ${PLAN_PRICING["pro-annual"].generations} swaps/mo)`,
  studio: `$${PLAN_PRICING.studio.monthly}/mo (${PLAN_PRICING.studio.generations} swaps/mo)`,
  "studio-annual": `$${PLAN_PRICING["studio-annual"].yearly}/yr ($${PLAN_PRICING["studio-annual"].yearlyPerMonth}/mo, ${PLAN_PRICING["studio-annual"].generations} swaps/mo)`,
};

const TIER_OF = (text) => {
  const s = String(text).toLowerCase();
  // "Studio yearly" carries both words; the more specific tier wins.
  if (s.includes("studio")) return s.includes("yearly") ? "studio-annual" : "studio";
  if (s.includes("yearly")) return "pro-annual";
  if (s.includes("pack")) return "pack";
  if (s.includes("pro")) return "pro";
  if (s.includes("free")) return "free";
  return null;
};

const pricing = JSON.parse(readFileSync(CONTENT, "utf8"));

// Collect every money token the page states, attributed to its tier.
const found = { free: [], pack: [], pro: [], "pro-annual": [], studio: [], "studio-annual": [] };

for (const item of pricing.sections.find((s) => s.id === "plans")?.items ?? []) {
  const tier = TIER_OF(item.title) ?? TIER_OF(item.body) ?? "free";
  for (const token of moneyTokens(`${item.title} ${item.body}`)) found[tier].push(token.amount);
}
for (const row of pricing.sections.find((s) => s.id === "comparison")?.table?.rows ?? []) {
  // Columns are [Plan, You pay, Cloud uses, Term, Suits]; the plan name leads each row.
  const tier = TIER_OF(row.cells[0]);
  if (!tier) continue;
  for (const cell of row.cells.slice(1)) {
    for (const token of moneyTokens(cell)) found[tier].push(token.amount);
  }
}
for (const node of pricing.schema?.["@graph"] ?? []) {
  for (const offer of node?.offers ?? []) {
    const price = Number(offer?.price);
    if (Number.isNaN(price)) continue;
    const tier = TIER_OF(offer.name) ?? (price === 0 ? "free" : null);
    if (tier) found[tier].push(price);
  }
}

const sameSet = (a, b) => new Set(a).size === new Set(b).size && [...new Set(a)].every((x) => new Set(b).has(x));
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
const canonical = new Set([
  PLAN_PRICING.free.price,
  PLAN_PRICING.pack.once,
  PLAN_PRICING.pack.perSwap,
  PLAN_PRICING.pro.intro,
  PLAN_PRICING.pro.monthly,
  PLAN_PRICING["pro-annual"].yearlyPerMonth,
  PLAN_PRICING["pro-annual"].yearly,
  PLAN_PRICING.studio.monthly,
  PLAN_PRICING["studio-annual"].yearlyPerMonth,
  PLAN_PRICING["studio-annual"].yearly,
]);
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
  ? `Step-4 price verification closed: ${matchedCount}/${tiers.length} tiers matched against backend/pricing.mjs — Free ${PAGE_SUMMARY.free}; 40-Swap Pack ${PAGE_SUMMARY.pack}; Pro ${PAGE_SUMMARY.pro}; Pro yearly ${PAGE_SUMMARY["pro-annual"]}; Studio ${PAGE_SUMMARY.studio}; Studio yearly ${PAGE_SUMMARY["studio-annual"]}${renderedChecked ? "; rendered /pricing/ carries no off-canon price" : ""}.`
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
