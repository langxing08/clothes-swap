// Purchased cloud swaps, resolved for one subject. The payment webhook
// (backend/pay.mjs) writes one entitlements row per purchase; this module is
// the only reader, so /api/pay/plan and the metered route in
// backend/swap-cloud.mjs can never disagree about what a buyer owns.
// The free tier has no cloud allowance at all (the backend contract): its
// swap runs on the visitor's device (one a day, counted on the device), so a
// subject without a purchase row has nothing here. Consumption lives in the
// contract-shaped usage_counts(user_id, period, used, pack_remaining) table;
// a failed swap refunds the credit (the owner's rule: 失败不扣额度).
import { PLAN_PRICING } from "./pricing.mjs";

export const SWAPS_PER_MONTH_PRO = PLAN_PRICING.pro.generations; // 40
export const SWAPS_PER_MONTH_STUDIO = PLAN_PRICING.studio.generations; // 120
export const SWAPS_PER_PACK_20 = PLAN_PRICING["pack-20"].generations; // 20, never expire
export const SWAPS_PER_PACK_LEGACY = 3; // buyers of the retired 3 Swap Pack keep their 3
// Names the older modules imported; kept so backend/pay.mjs and anything else
// that predates the Studio tiers keeps compiling against one meaning.
export const SWAPS_PER_MONTH = SWAPS_PER_MONTH_PRO;
export const SWAPS_PER_PACK = SWAPS_PER_PACK_LEGACY;

const MONTHLY_TIERS = {
  pro: SWAPS_PER_MONTH_PRO,
  "pro-annual": SWAPS_PER_MONTH_PRO,
  studio: SWAPS_PER_MONTH_STUDIO,
  "studio-annual": SWAPS_PER_MONTH_STUDIO,
};
const isPackTier = (tier) => tier === "pack" || tier === "pack-20";

// The shape resolveEntitlement returns (a comment, not a type — this is .mjs):
// { plan: "pro" | "pro-annual" | "studio" | "studio-annual" | "pack" | "pack-20" | null,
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

function packTotal(tiers) {
  return tiers.reduce((sum, t) => sum + (t === "pack-20" ? SWAPS_PER_PACK_20 : t === "pack" ? SWAPS_PER_PACK_LEGACY : 0), 0);
}

export async function resolveEntitlement(env, subject) {
  if (!subject) return { plan: null, left: 0, resets: null, charge: null };
  const tiers = await tiersOf(env, subject);
  const monthly = (await usageRow(env.DB, subject, monthKey())) || { used: 0, pack_remaining: 0 };
  const pack = (await usageRow(env.DB, subject, "pack")) || { used: 0, pack_remaining: 0 };
  const monthlyUsed = Number(monthly.used || 0);
  const packUsed = Number(pack.used || 0);
  const studio = tiers.find((t) => t === "studio" || t === "studio-annual");
  if (studio) {
    return { plan: studio, left: Math.max(0, SWAPS_PER_MONTH_STUDIO - monthlyUsed), resets: "month", charge: { kind: "monthly", period: monthKey() } };
  }
  const pro = tiers.find((t) => t === "pro" || t === "pro-annual");
  if (pro) {
    return { plan: pro, left: Math.max(0, SWAPS_PER_MONTH_PRO - monthlyUsed), resets: "month", charge: { kind: "monthly", period: monthKey() } };
  }
  const total = packTotal(tiers);
  if (total > 0) {
    return { plan: tiers.includes("pack-20") ? "pack-20" : "pack", left: Math.max(0, total - packUsed), resets: "never", charge: { kind: "pack", period: "pack" } };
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
  const isPack = isPackTier(plan);
  const period = isPack ? "pack" : monthKey();
  const current = (await usageRow(env.DB, subject, period)) || { used: 0, pack_remaining: 0 };
  const used = Number(current.used || 0) + 1;
  let packRemaining = 0;
  if (isPack) {
    const tiers = await tiersOf(env, subject);
    packRemaining = Math.max(0, packTotal(tiers) - used);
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

// A failed swap must not charge the buyer: put the credit back.
export async function refundSwap(env, subject, plan) {
  const isPack = isPackTier(plan);
  const period = isPack ? "pack" : monthKey();
  const current = await usageRow(env.DB, subject, period);
  if (!current) return;
  const used = Math.max(0, Number(current.used || 0) - 1);
  let packRemaining = 0;
  if (isPack) {
    const tiers = await tiersOf(env, subject);
    packRemaining = Math.max(0, packTotal(tiers) - used);
  }
  await env.DB
    .prepare("UPDATE usage_counts SET used = ?3, pack_remaining = ?4 WHERE user_id = ?1 AND period = ?2")
    .bind(subject, period, used, packRemaining)
    .run();
}
