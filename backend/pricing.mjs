// The pricing contract (plan pricing.md, monetization/1.3): one source of
// truth for every price this site states and charges. backend/pay.mjs meters
// the paid cloud lane against it, /pricing/ renders it from the frozen copy,
// and scripts/pricing-check.mjs cross-checks every price string the pricing
// page renders against these numbers — so a price can only change here.
// All amounts in USD. The free tier swaps on the visitor's device (one swap
// a day) and costs the site nothing; every cloud swap sold here is a paid one.
export const PLAN_PRICING = {
  free: { label: "Free", price: 0, deviceSwapsPerDay: 1, generations: 0 },
  pro: { label: "Pro", monthly: 5.99, introFirstMonth: 2.19, generations: 40 },
  "pro-annual": { label: "Pro yearly", yearly: 59, yearlyPerMonth: 4.92, generations: 40 },
  studio: { label: "Studio", monthly: 19.99, generations: 120, priorityQueue: true, batchMode: true },
  "studio-annual": { label: "Studio yearly", yearly: 199, yearlyPerMonth: 16.58, generations: 120, priorityQueue: true, batchMode: true },
  "pack-20": { label: "20 Cloud Swaps", once: 7, generations: 20, neverExpires: true },
};

// The entry offer (the contract's one primary upgrade button): Pro's first
// month at $2.19. It is standing (no endsAt in the contract), so it has no
// countdown and never expires; the client composes its words from
// lib/ui-strings.ts and only the numbers/href from here.
export const ENTRY_OFFER = {
  id: "pro-intro",
  tierId: "pro",
  plan: "pro",
  introPrice: PLAN_PRICING.pro.introFirstMonth,
  regularPrice: PLAN_PRICING.pro.monthly,
  href: "/api/pay/checkout?plan=pro&offer=pro-intro",
};

// The comparison order for paid offers: the entry offer's tier first, then
// the other tiers as comparison (never a second button at one moment).
export const PAID_TIERS = [
  { id: "pro", name: PLAN_PRICING.pro.label, price_usd: PLAN_PRICING.pro.monthly, intro_usd: PLAN_PRICING.pro.introFirstMonth, generations: PLAN_PRICING.pro.generations },
  { id: "pro-annual", name: PLAN_PRICING["pro-annual"].label, price_usd: PLAN_PRICING["pro-annual"].yearly, generations: PLAN_PRICING["pro-annual"].generations },
  { id: "studio", name: PLAN_PRICING.studio.label, price_usd: PLAN_PRICING.studio.monthly, generations: PLAN_PRICING.studio.generations },
  { id: "studio-annual", name: PLAN_PRICING["studio-annual"].label, price_usd: PLAN_PRICING["studio-annual"].yearly, generations: PLAN_PRICING["studio-annual"].generations },
  { id: "pack-20", name: PLAN_PRICING["pack-20"].label, price_usd: PLAN_PRICING["pack-20"].once, generations: PLAN_PRICING["pack-20"].generations },
];
