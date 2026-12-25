import { z } from "zod";
import { requirePermission, requireReauth } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { BANK_SETTINGS_KEY, SITE_SETTINGS_KEY } from "@/lib/constants";
import { getSetting, setSetting, getBankSettings, getSiteSettings, DEFAULT_BANK, DEFAULT_SITE, DEFAULT_REWARDS, isBankConfigured, type BankSettings, type SiteSettings, type RewardSettings } from "@/server/settings";
import { writeAudit } from "@/server/audit";
import { getAdminSettings } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  bank: z.object({
    bank_name: z.string().max(120), account_number: z.string().max(60), account_holder: z.string().max(120),
    instructions: z.string().max(1000), contact_phone: z.string().max(40), contact_email: z.string().max(200),
  }).optional(),
  site: z.object({
    tagline: z.string().max(200), contact_email: z.string().max(200), contact_phone: z.string().max(40),
    facebook_url: z.string().max(300), tiktok_url: z.string().max(300), maintenance_mode: z.boolean(),
    maintenance_message: z.string().max(500), new_movies_notifications: z.boolean(),
  }).optional(),
  rewards: z.object({
    referral_enabled: z.boolean(), referral_reward_type: z.enum(["PREMIUM_DAYS", "NOTE"]), referral_reward_value: z.number().int().min(0).max(365),
    referral_reward_note: z.string().max(500), first_purchase_coupon_enabled: z.boolean(), gift_purchase_enabled: z.boolean(), gift_expiry_days: z.number().int().min(0).max(3650),
  }).optional(),
});

export async function GET() {
  try {
    await requirePermission("settings.manage");
    return ok(await getAdminSettings(await getDb()));
  } catch (err) {
    return fail(err);
  }
}

export async function PUT(req: Request) {
  try {
    const auth = await requirePermission("settings.manage");
    await requireReauth(auth);
    const body = await readJson(req, schema);
    const db = await getDb();
    const admin = { id: auth.user.id, role: auth.user.role_code };
    if (body.bank) {
      const before = await getBankSettings(db);
      const next: BankSettings = { ...DEFAULT_BANK, ...body.bank, updated_at: new Date().toISOString() };
      await setSetting(db, BANK_SETTINGS_KEY, next, auth.user.id);
      await writeAudit(db, { actorId: auth.user.id, actorRole: auth.user.role_code, action: "BANK_SETTINGS_UPDATED", entityType: "settings", entityId: BANK_SETTINGS_KEY, summary: `Банкны тохиргоо шинэчлэв (${isBankConfigured(next) ? "бүрэн" : "дутуу"})`, before: { bank_name: before.bank_name, configured: isBankConfigured(before) }, after: { bank_name: next.bank_name, configured: isBankConfigured(next) } });
    }
    if (body.site) {
      const before = await getSiteSettings(db);
      await setSetting<SiteSettings>(db, SITE_SETTINGS_KEY, { ...DEFAULT_SITE, ...body.site }, auth.user.id);
      await writeAudit(db, { actorId: auth.user.id, actorRole: auth.user.role_code, action: "SITE_SETTINGS_UPDATED", entityType: "settings", entityId: SITE_SETTINGS_KEY, summary: "Сайтын тохиргоо шинэчлэв", before: { maintenance_mode: before.maintenance_mode }, after: { maintenance_mode: body.site.maintenance_mode } });
    }
    if (body.rewards) {
      const before = await getSetting<RewardSettings>(db, "rewards", DEFAULT_REWARDS);
      await setSetting<RewardSettings>(db, "rewards", body.rewards, auth.user.id);
      await writeAudit(db, { actorId: auth.user.id, actorRole: auth.user.role_code, action: "REWARD_SETTINGS_UPDATED", entityType: "settings", entityId: "rewards", summary: "Урамшууллын тохиргоо шинэчлэв", before: { referral_enabled: before.referral_enabled, gift_purchase_enabled: before.gift_purchase_enabled }, after: { referral_enabled: body.rewards.referral_enabled, gift_purchase_enabled: body.rewards.gift_purchase_enabled } });
    }
    return ok(await getAdminSettings(db));
  } catch (err) {
    return fail(err);
  }
}
