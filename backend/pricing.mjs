// The plan prices, as one source of truth. backend/generate.mjs serves them in
// its 402 tier card, /pricing/ states them, and scripts/pricing-check.mjs
// cross-checks every price string the pricing page renders against them — so a
// price can only change here. All amounts in USD.
export const PLAN_PRICING = {
  free: { label: "Free", price: 0 },
  pro: { label: "Pro", intro: 4, monthly: 10, yearly: 100, yearlyPerMonth: 8.33, generations: 80 },
  studio: { label: "Studio", monthly: 22, yearly: 220, yearlyPerMonth: 18.33, generations: 200 },
  pack: { label: "40 Swap Pack", once: 10, generations: 40 },
};

// The upgrade card the 402 allowance_exhausted answer carries. Kept here so the
// card's prices and the pricing page can never drift apart.
export const PAID_TIERS = [
  { name: PLAN_PRICING.pro.label, price_usd: PLAN_PRICING.pro.monthly, generations: PLAN_PRICING.pro.generations },
  { name: PLAN_PRICING.studio.label, price_usd: PLAN_PRICING.studio.monthly, generations: PLAN_PRICING.studio.generations },
  { name: PLAN_PRICING.pack.label, price_usd: PLAN_PRICING.pack.once, generations: PLAN_PRICING.pack.generations },
];
