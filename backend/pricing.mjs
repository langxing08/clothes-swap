// The plan prices, as one source of truth (the pricing contract, plan
// pricing.md, monetization/1.3). backend/swap-cloud.mjs meters the paid cloud
// lane against /pricing/ states the prices, and scripts/pricing-check.mjs
// cross-checks every price string the pricing page renders against them — so a
// price can only change here. All amounts in USD. The free tier swaps on the
// visitor's device and costs the site nothing; every cloud swap sold here is a
// paid one. Pro's first month is $2.99 for new customers (their first
// subscription period only), then $9 a month.
export const PLAN_PRICING = {
  free: { label: "Free", price: 0, deviceSwaps: "no use count" },
  "pack-40": { label: "40-Swap Pack", once: 9, generations: 40, perSwap: 0.225 },
  pro: { label: "Pro", monthly: 9, intro: 2.99, generations: 50, garments: 3 },
  "pro-annual": { label: "Pro yearly", yearly: 90, yearlyPerMonth: 7.5, generations: 50, garments: 3 },
  studio: { label: "Studio", monthly: 19, generations: 140, garments: 5, batch: true },
  "studio-annual": { label: "Studio yearly", yearly: 190, yearlyPerMonth: 15.83, generations: 140, garments: 5, batch: true },
};

// Legacy alias: scripts/pricing-check.mjs and older readers use the pack's
// original key; it is the same tier as "pack-40", never a second product.
PLAN_PRICING.pack = PLAN_PRICING["pack-40"];

// The 402 allowance card: the entry offer (Pro's first month, the
// lowest-friction paid way in the contract) first, then the other tiers as the
// comparison. The client tool renders these numbers inside its Paywall cards,
// never as its own invented price.
export const PAID_TIERS = [
  { id: "pro", name: PLAN_PRICING.pro.label, price_usd: PLAN_PRICING.pro.monthly, intro_usd: PLAN_PRICING.pro.intro, generations: PLAN_PRICING.pro.generations },
  { id: "pro-annual", name: PLAN_PRICING["pro-annual"].label, price_usd: PLAN_PRICING["pro-annual"].yearly, yearlyPerMonth: PLAN_PRICING["pro-annual"].yearlyPerMonth, generations: PLAN_PRICING["pro-annual"].generations },
  { id: "pack-40", name: PLAN_PRICING["pack-40"].label, price_usd: PLAN_PRICING["pack-40"].once, generations: PLAN_PRICING["pack-40"].generations },
  { id: "studio", name: PLAN_PRICING.studio.label, price_usd: PLAN_PRICING.studio.monthly, generations: PLAN_PRICING.studio.generations },
  { id: "studio-annual", name: PLAN_PRICING["studio-annual"].label, price_usd: PLAN_PRICING["studio-annual"].yearly, yearlyPerMonth: PLAN_PRICING["studio-annual"].yearlyPerMonth, generations: PLAN_PRICING["studio-annual"].generations },
];
