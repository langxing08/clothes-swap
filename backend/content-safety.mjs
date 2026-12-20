// Waffo content-safety scan — every server-side AI generation passes it first.
// The scan rides on the same Waffo merchant credentials as the payment lane
// (backend/pay.mjs): production uses the live PAYMENT_* pair, a preview the
// PAYMENT_TEST_* pair with the live pair as fallback. No scan, no generation:
// when the keys are missing or the scan service is unreachable or erroring,
// the verdict is "review" (service_degraded) and the caller pauses the job —
// never a silent pass-through.

import { WaffoPancake } from "@waffo/pancake-ts";

export function waffoScanClient(env) {
  const production = String(env.SHIPSITE_ENVIRONMENT || "") === "production";
  const merchantId = production ? env.PAYMENT_MERCHANT_ID : (env.PAYMENT_TEST_MERCHANT_ID || env.PAYMENT_MERCHANT_ID);
  const privateKey = production ? env.PAYMENT_PRIVATE_KEY : (env.PAYMENT_TEST_PRIVATE_KEY || env.PAYMENT_PRIVATE_KEY);
  if (!merchantId || !privateKey) return null;
  return new WaffoPancake({ merchantId, privateKey });
}

export async function scanPrompt(env, prompt) {
  const client = waffoScanClient(env);
  if (!client) {
    return { verdict: { action: "review", reasonCode: "service_degraded" } };
  }
  try {
    const verdict = await client.contentSafety.scanPrompt({ prompt, locale: "en", semantic: "enforce" });
    if (!verdict || !verdict.action) {
      // A scan without a verdict proves nothing: treat it as degraded.
      return { verdict: { action: "review", reasonCode: "service_degraded" } };
    }
    return { verdict };
  } catch {
    return { verdict: { action: "review", reasonCode: "service_degraded" } };
  }
}
