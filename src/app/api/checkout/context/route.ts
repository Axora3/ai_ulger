import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { getBankSettings, getRewardSettings, isBankConfigured } from "@/server/settings";
import { listPublicPlans } from "@/server/services/payments-service";
import { currentAuth } from "@/server/auth";

export const dynamic = "force-dynamic";

/** Checkout хуудаст шаардлагатай нийтэд нээлттэй тохиргоо: банкны данс (тохируулсан бол), багц, урамшууллын идэвх. */
export async function GET() {
  try {
    const db = await getDb();
    const [bank, plans, rewards, auth] = await Promise.all([getBankSettings(db), listPublicPlans(db), getRewardSettings(db), currentAuth()]);
    return ok({
      bank: bank.account_number ? bank : { ...bank, account_number: "", account_holder: "", bank_name: "" },
      bankConfigured: isBankConfigured(bank),
      plans: plans.map((p) => ({ code: p.code, name: p.name, description: p.description, priceMnt: p.price_mnt, durationDays: p.duration_days })),
      giftPurchaseEnabled: rewards.gift_purchase_enabled,
      referralEnabled: rewards.referral_enabled,
      loggedIn: Boolean(auth),
    });
  } catch (err) {
    return fail(err);
  }
}
