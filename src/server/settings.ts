import type { Db } from "./db";
import { BANK_SETTINGS_KEY, SITE_SETTINGS_KEY } from "@/lib/constants";
import { APP_NAME, APP_TAGLINE } from "@/lib/constants";

export type BankSettings = {
  bank_name: string;
  account_number: string;
  account_holder: string;
  instructions: string;
  contact_phone: string;
  contact_email: string;
  updated_at?: string;
};

export const DEFAULT_BANK: BankSettings = {
  bank_name: "",
  account_number: "",
  account_holder: "",
  instructions: "Гүйлгээний утган дээр захиалгын гүйлгээний кодыг заавал бичнэ үү. Баримтын зургаа байршуулсны дараа админ бодит гүйлгээтэй тулгаж баталгаажуулна.",
  contact_phone: "",
  contact_email: "",
};

export function isBankConfigured(bank: Partial<BankSettings> | null | undefined): boolean {
  return Boolean(bank && bank.bank_name?.trim() && bank.account_number?.trim() && bank.account_holder?.trim());
}

export type SiteSettings = {
  tagline: string;
  contact_email: string;
  contact_phone: string;
  facebook_url: string;
  tiktok_url: string;
  maintenance_mode: boolean;
  maintenance_message: string;
  new_movies_notifications: boolean;
};

export const DEFAULT_SITE: SiteSettings = {
  tagline: APP_TAGLINE,
  contact_email: "",
  contact_phone: "",
  facebook_url: "",
  tiktok_url: "",
  maintenance_mode: false,
  maintenance_message: "Систем түр засвартай байна. Удалгүй буцаж ирнэ үү.",
  new_movies_notifications: true,
};

export type RewardSettings = {
  referral_enabled: boolean;
  referral_reward_type: "PREMIUM_DAYS" | "NOTE";
  referral_reward_value: number;
  referral_reward_note: string;
  first_purchase_coupon_enabled: boolean;
  gift_purchase_enabled: boolean;
  gift_expiry_days: number;
};

export const DEFAULT_REWARDS: RewardSettings = {
  referral_enabled: false,
  referral_reward_type: "NOTE",
  referral_reward_value: 0,
  referral_reward_note: "",
  first_purchase_coupon_enabled: false,
  gift_purchase_enabled: false,
  gift_expiry_days: 0,
};

export async function getSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const res = await db.query<{ value: T }>("SELECT value FROM system_settings WHERE key = $1", [key]);
  if (res.rows.length === 0) return fallback;
  return { ...fallback, ...(res.rows[0].value as object) } as T;
}

export async function setSetting<T extends object>(db: Db, key: string, value: T, updatedBy: string | null): Promise<void> {
  await db.query(
    `INSERT INTO system_settings(key, value, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), updatedBy],
  );
}

export async function getBankSettings(db: Db): Promise<BankSettings> {
  const bank = await getSetting<BankSettings>(db, BANK_SETTINGS_KEY, DEFAULT_BANK);
  return { ...bank, instructions: bank.instructions || DEFAULT_BANK.instructions };
}

export async function getSiteSettings(db: Db): Promise<SiteSettings> {
  return getSetting<SiteSettings>(db, SITE_SETTINGS_KEY, DEFAULT_SITE);
}

export async function getRewardSettings(db: Db): Promise<RewardSettings> {
  return getSetting<RewardSettings>(db, "rewards", DEFAULT_REWARDS);
}

export function publicSiteSettings(site: SiteSettings) {
  return {
    tagline: site.tagline || APP_TAGLINE,
    contact_email: site.contact_email,
    contact_phone: site.contact_phone,
    facebook_url: site.facebook_url,
    tiktok_url: site.tiktok_url,
    appName: APP_NAME,
  };
}
