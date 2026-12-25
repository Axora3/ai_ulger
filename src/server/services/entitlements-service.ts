import crypto from "node:crypto";
import type { Db } from "../db";
import { AppError } from "../errors";
import { computeNewExpiry, splitRemaining } from "@/lib/time";
import type { EntitlementRow, OrderRow } from "./rows";

export async function getEntitlementsForUser(db: Db, userId: string): Promise<EntitlementRow[]> {
  const res = await db.query<EntitlementRow>("SELECT * FROM entitlements WHERE user_id = $1 ORDER BY expires_at DESC", [userId]);
  return res.rows;
}

export type ActiveAccessSummary = {
  premium: { active: boolean; expiresAt: string | null; daysLeft: number; hoursLeft: number } | null;
  movieEntitlements: { entitlementId: string; movieId: string; expiresAt: string; startsAt: string; daysLeft: number; hoursLeft: number; orderId: string }[];
  activeCount: number;
};

export async function getAccessSummary(db: Db, userId: string, now: Date = new Date()): Promise<ActiveAccessSummary> {
  const all = await getEntitlementsForUser(db, userId);
  const active = all.filter((e) => {
    if (e.revoked_at) return false;
    return new Date(e.starts_at).getTime() <= now.getTime() && new Date(e.expires_at).getTime() > now.getTime();
  });
  const premiumRows = all.filter((e) => e.type === "PREMIUM" && !e.revoked_at);
  const premiumActive = active.filter((e) => e.type === "PREMIUM");
  const latestPremium = premiumRows.reduce<EntitlementRow | null>((best, e) => (!best || new Date(e.expires_at) > new Date(best.expires_at) ? e : best), null);
  let premium: ActiveAccessSummary["premium"] = null;
  if (latestPremium) {
    const rem = splitRemaining(latestPremium.expires_at, now);
    premium = {
      active: premiumActive.length > 0 && new Date(latestPremium.expires_at).getTime() > now.getTime(),
      expiresAt: latestPremium.expires_at,
      daysLeft: rem.days,
      hoursLeft: rem.hours,
    };
  }
  const movieEntitlements = active
    .filter((e) => e.type === "MOVIE" && e.movie_id)
    .map((e) => {
      const rem = splitRemaining(e.expires_at, now);
      return {
        entitlementId: e.id,
        movieId: e.movie_id as string,
        expiresAt: e.expires_at,
        startsAt: e.starts_at,
        orderId: e.order_id,
        daysLeft: rem.days,
        hoursLeft: rem.hours,
      };
    });
  return { premium, movieEntitlements, activeCount: active.length };
}

/**
 * Зөвшөөрөгдсөн order-ийн эрхийг үүсгэнэ/сунгана. Transaction дотор дуудагдана.
 * - Нэг order → нэг entitlement мөр (unique order_id,type) тул давхар approval эрх давхар нэмэхгүй.
 * - Сунгалт: new_expiry = max(existing_max_expiry, now) + duration; шинэ мөр нь үргэлжилсэн хугацаатай.
 * - Refund хийхэд зөвхөн тухайн order-ийн мөрийг хүчингүй болгоно — бусад худалдан авалт хөндөгдөхгүй.
 */
export async function grantEntitlementForOrder(tx: Db, order: OrderRow, now: Date = new Date()): Promise<EntitlementRow> {
  const type = order.type === "PREMIUM" ? "PREMIUM" : "MOVIE";
  const existingForOrder = await tx.query<EntitlementRow>("SELECT * FROM entitlements WHERE order_id = $1 AND type = $2", [order.id, type]);
  if (existingForOrder.rows.length > 0) return existingForOrder.rows[0];

  // Нэг хэрэглэгчийн эрхийн сунгалтыг цуваа болгож serialize хийнэ.
  await tx.query("SELECT id FROM profiles WHERE id = $1 FOR UPDATE", [order.user_id]);

  const maxRes =
    type === "PREMIUM"
      ? await tx.query<{ max_exp: string | null }>(
          "SELECT max(expires_at) AS max_exp FROM entitlements WHERE user_id = $1 AND type = 'PREMIUM' AND revoked_at IS NULL",
          [order.user_id],
        )
      : await tx.query<{ max_exp: string | null }>(
          "SELECT max(expires_at) AS max_exp FROM entitlements WHERE user_id = $1 AND type = 'MOVIE' AND movie_id = $2 AND revoked_at IS NULL",
          [order.user_id, order.movie_id],
        );
  const maxExp = maxRes.rows[0]?.max_exp ? new Date(maxRes.rows[0].max_exp) : null;
  const startsAt = maxExp && maxExp.getTime() > now.getTime() ? maxExp : now;
  const expiresAt = computeNewExpiry(maxExp, now, order.duration_days);

  const inserted = await tx.query<EntitlementRow>(
    `INSERT INTO entitlements(user_id, type, movie_id, order_id, starts_at, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [order.user_id, type, type === "MOVIE" ? order.movie_id : null, order.id, startsAt, expiresAt],
  );
  return inserted.rows[0];
}

export async function revokeOrderEntitlement(tx: Db, orderId: string, reason: string, now: Date = new Date()): Promise<number> {
  const res = await tx.query(
    "UPDATE entitlements SET revoked_at = $2, revoke_reason = $3, updated_at = $2 WHERE order_id = $1 AND revoked_at IS NULL",
    [orderId, now, reason],
  );
  return res.rowCount;
}

function stamp(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

function randomCode(len: number): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

/**
 * Үнэгүй/компенсацийн эрх (гараар нээх, бэлэг, referral reward) нь 0₮-ийн APPROVED order
 * үүсгэснээр олгогдоно. Ингэснээр бүх эрх нэг ижил audit trail-тай болно.
 */
export async function createComplimentaryOrder(
  tx: Db,
  input: { userId: string; type: "SINGLE_MOVIE" | "PREMIUM"; movieId?: string | null; durationDays: number; source: string; actorId: string | null; note?: string },
  now: Date = new Date(),
): Promise<OrderRow> {
  const code = `COMP-${randomCode(10)}`;
  const orderNumber = `ULG-${stamp(now)}-${randomCode(6)}`;
  const snapshot = { source: input.source, actor_id: input.actorId, note: input.note ?? null, unit_price_mnt: 0, total_mnt: 0 };
  const inserted = await tx.query<OrderRow>(
    `INSERT INTO orders(order_number, user_id, type, plan_id, movie_id, status, amount_mnt, discount_mnt, total_mnt, transaction_code, purpose, duration_days,
                         price_snapshot, bank_snapshot, expires_at, approved_at)
     VALUES ($1,$2,$3,NULL,$4,'APPROVED',0,0,0,$5,'SELF',$6,$7::jsonb,'{}'::jsonb,$8,$8) RETURNING *`,
    [orderNumber, input.userId, input.type, input.type === "SINGLE_MOVIE" ? input.movieId ?? null : null, code, input.durationDays, JSON.stringify(snapshot), now],
  );
  return inserted.rows[0];
}

export async function grantComplimentaryEntitlement(
  tx: Db,
  input: { userId: string; type: "SINGLE_MOVIE" | "PREMIUM"; movieId?: string | null; durationDays: number; source: string; actorId: string | null; note?: string },
  now: Date = new Date(),
): Promise<{ order: OrderRow; entitlement: EntitlementRow }> {
  if (input.type === "SINGLE_MOVIE" && !input.movieId) throw new AppError("VALIDATION_ERROR", 400, { field: "movieId" });
  const order = await createComplimentaryOrder(tx, input, now);
  const entitlement = await grantEntitlementForOrder(tx, order, now);
  return { order, entitlement };
}

/** Тухайн order-ийн төлбөртэй контент үзсэн эсэх. */
export async function hasPaidPlaybackForOrder(tx: Db, orderId: string): Promise<boolean> {
  const res = await tx.query("SELECT 1 FROM paid_playback_events WHERE order_id = $1 LIMIT 1", [orderId]);
  return res.rows.length > 0;
}
