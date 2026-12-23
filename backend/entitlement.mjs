// Purchased cloud swaps, resolved for one subject. The payment webhook
// (backend/pay.mjs) writes one entitlements row per purchase; this module is
// the only reader, so /api/pay/plan and the metered route in
// backend/swap-cloud.mjs can never disagree about what a buyer owns.
// The free tier has no cloud allowance at all (0 cloud uses, the backend
// contract): its swap runs on the visitor's device, so a subject without a
// purchase row has nothing here. Consumption lives in the contract-shaped
// usage_counts(user_id, period, used, pack_remaining) table; a failed
// prediction refunds the credit (the owner's rule: 失败不扣额度).
export const SWAPS_PER_PACK = 40;
// Monthly cloud allowances by tier (the pricing contract): Pro and its yearly
// plan 50 a month, Studio and its yearly plan 140.
export const SWAPS_PER_MONTH = { pro: 50, "pro-annual": 50, studio: 140, "studio-annual": 140 };

// The shape resolveEntitlement returns (a comment, not a type — this is .mjs):
// { plan: "pro" | "pro-annual" | "studio" | "studio-annual" | "pack-40" | null,
//   left: number,                   // cloud swaps still allowed
//   resets: "month" | "never" | null,
//   charge: { kind: "monthly" | "pack", period: string } | null }

function monthKey() {
  return new Date().toISOString().slice(0, 7);
}

async function usageRow(db, subject, period) {
  try {
    return await db
      .prepare("SELECT used, pack_remaining FROM usage_counts WHERE user_id = ?1 AND period = ?2")
      .bind(subject, period)
      .first();
  } catch {
    return null;
  }
}

async function tiersOf(env, subject) {
  try {
    const rows = await env.DB.prepare("SELECT tier FROM entitlements WHERE subject = ?1").bind(subject).all();
    return (rows.results || []).map((r) => String(r.tier));
  } catch {
    return [];
  }
}

export async function resolveEntitlement(env, subject) {
  if (!subject) return { plan: null, left: 0, resets: null, charge: null };
  const tiers = await tiersOf(env, subject);
  const monthly = (await usageRow(env.DB, subject, monthKey())) || { used: 0, pack_remaining: 0 };
  const pack = (await usageRow(env.DB, subject, "pack")) || { used: 0, pack_remaining: 0 };
  const monthlyUsed = Number(monthly.used || 0);
  const packUsed = Number(pack.used || 0);
  const packs = tiers.filter((t) => t === "pack-40" || t === "pack").length;
  const monthlyTier = tiers.find((t) => t === "studio" || t === "studio-annual" || t === "pro" || t === "pro-annual");
  if (monthlyTier) {
    return { plan: monthlyTier, left: Math.max(0, (SWAPS_PER_MONTH[monthlyTier] || 0) - monthlyUsed), resets: "month", charge: { kind: "monthly", period: monthKey() } };
  }
  if (packs > 0) {
    return { plan: "pack-40", left: Math.max(0, packs * SWAPS_PER_PACK - packUsed), resets: "never", charge: { kind: "pack", period: "pack" } };
  }
  return { plan: null, left: 0, resets: null, charge: null };
}

// What the counters currently say, for /api/pay/plan and the metered route.
export async function usageSummary(env, subject) {
  if (!subject) return { monthlyUsed: 0, packUsed: 0, packRemaining: 0 };
  const monthly = (await usageRow(env.DB, subject, monthKey())) || { used: 0, pack_remaining: 0 };
  const pack = (await usageRow(env.DB, subject, "pack")) || { used: 0, pack_remaining: 0 };
  return {
    monthlyUsed: Number(monthly.used || 0),
    packUsed: Number(pack.used || 0),
    packRemaining: Number(pack.pack_remaining || 0),
  };
}

// One successful cloud swap consumes one credit. `used` stays the
// authoritative counter; pack_remaining mirrors what is left (the contract's
// column), so a reader never has to recompute it from entitlements.
export async function consumeSwap(env, subject, plan) {
  const isPack = plan === "pack-40" || plan === "pack";
  const period = isPack ? "pack" : monthKey();
  const current = (await usageRow(env.DB, subject, period)) || { used: 0, pack_remaining: 0 };
  const used = Number(current.used || 0) + 1;
  let packRemaining = 0;
  if (isPack) {
    const packs = (await tiersOf(env, subject)).filter((t) => t === "pack-40" || t === "pack").length;
    packRemaining = Math.max(0, packs * SWAPS_PER_PACK - used);
  }
  await env.DB
    .prepare(
      "INSERT INTO usage_counts (user_id, period, used, pack_remaining) VALUES (?1, ?2, ?3, ?4) " +
        "ON CONFLICT (user_id, period) DO UPDATE SET used = excluded.used, pack_remaining = excluded.pack_remaining"
    )
    .bind(subject, period, used, packRemaining)
    .run();
  return { used, packRemaining };
}

// The consumed counts for the plan response, straight from the
// contract-shaped usage_counts table (backend contract: success decrements it).
export async function getUsageUsed(db, subject, period) {
  const row = await usageRow(db, subject, period);
  return Number(row?.used || 0);
}

// A failed prediction must not charge the buyer: put the credit back.
export async function refundSwap(env, subject, plan) {
  const isPack = plan === "pack-40" || plan === "pack";
  const period = isPack ? "pack" : monthKey();
  const current = await usageRow(env.DB, subject, period);
  if (!current) return;
  const used = Math.max(0, Number(current.used || 0) - 1);
  let packRemaining = 0;
  if (isPack) {
    const packs = (await tiersOf(env, subject)).filter((t) => t === "pack-40" || t === "pack").length;
    packRemaining = Math.max(0, packs * SWAPS_PER_PACK - used);
  }
  await env.DB
    .prepare("UPDATE usage_counts SET used = ?3, pack_remaining = ?4 WHERE user_id = ?1 AND period = ?2")
    .bind(subject, period, used, packRemaining)
    .run();
}
