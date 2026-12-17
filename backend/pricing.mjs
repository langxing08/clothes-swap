// The plan prices, as one source of truth (the pricing contract, plan
// pricing.md). backend/swap-cloud.mjs meters the paid cloud lane against
// /pricing/ states the prices, and scripts/pricing-check.mjs cross-checks every
// price string the pricing page renders against them — so a price can only
// change here. All amounts in USD. The free tier swaps on the visitor's device
// and costs the site nothing; every cloud swap sold here is a paid one.
export const PLAN_PRICING = {
  free: { label: "Free", price: 0, deviceSwaps: "unlimited" },
  pack: { label: "3 Swap Pack", once: 2.99, generations: 3 },
  pro: { label: "Pro", monthly: 5, generations: 13 },
  "pro-annual": { label: "Pro yearly", yearly: 50, yearlyPerMonth: 4.17, generations: 13 },
};

// The 402 allowance card: the entry offer (the pack, the lowest-friction paid
// way in) first, then the Pro tiers as the comparison. The client tool renders
// these numbers inside its Paywall cards, never as its own invented price.
export const PAID_TIERS = [
  { id: "pack", name: PLAN_PRICING.pack.label, price_usd: PLAN_PRICING.pack.once, generations: PLAN_PRICING.pack.generations },
  { id: "pro", name: PLAN_PRICING.pro.label, price_usd: PLAN_PRICING.pro.monthly, generations: PLAN_PRICING.pro.generations },
  { id: "pro-annual", name: PLAN_PRICING["pro-annual"].label, price_usd: PLAN_PRICING["pro-annual"].yearly, generations: PLAN_PRICING["pro-annual"].generations },
];
