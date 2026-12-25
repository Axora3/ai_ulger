import { redirect } from "next/navigation";
import { getDb, type Db } from "./db";
import { currentAuth, type AuthContext } from "./auth";
import { getSiteSettings, type SiteSettings } from "./settings";
import { isStaffRole } from "@/lib/permissions";

export type SiteChrome = {
  site: SiteSettings;
  auth: AuthContext | null;
  unreadCount: number;
  isStaff: boolean;
};

/** Нийтэд нээлттэй layout-д хэрэгтэй session + сайтын тохиргоо + уншаагүй мэдэгдлийн тоо. */
export async function getSiteChrome(): Promise<SiteChrome> {
  const db = await getDb();
  const [site, auth] = await Promise.all([getSiteSettings(db), currentAuth()]);
  let unreadCount = 0;
  if (auth) {
    const r = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM notifications WHERE user_id = $1 AND read_at IS NULL", [auth.user.id]);
    unreadCount = Number(r.rows[0]?.c ?? 0);
  }
  return { site, auth, unreadCount, isStaff: auth ? isStaffRole(auth.user.role_code) : false };
}

export async function getUnreadCount(db: Db, userId: string, unreadOnly = true): Promise<number> {
  const r = await db.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM notifications WHERE user_id = $1${unreadOnly ? " AND read_at IS NULL" : ""}`,
    [userId],
  );
  return Number(r.rows[0]?.c ?? 0);
}

/** Нэвтрээгүй бол login руу (next параметртэй) чиглүүлнэ. */
export async function requirePageUser(nextPath: string): Promise<AuthContext> {
  const auth = await currentAuth();
  if (!auth) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  return auth;
}

/** Зөвхөн дотоод relative зам зөвшөөрнө (open redirect-ээс хамгаална). */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\") || next.includes("\n") || next.includes("\r")) return fallback;
  return next;
}

export function firstParam(v: string | string[] | undefined): string {
  if (Array.isArray(v)) return v[0] ?? "";
  return v ?? "";
}
