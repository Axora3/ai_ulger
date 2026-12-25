import type { Db } from "../db";
import { AppError } from "../errors";
import { createNotification } from "../notifications";
import { recordSecurityEvent, writeAudit } from "../audit";
import { grantEntitlementForOrder } from "./entitlements-service";
import { createComplimentaryOrder } from "./entitlements-service";
import type { OrderRow } from "./rows";

/** Хэрэглэгчийн өөрийн бүртгэлийг устгах хүсэлт. Идэвхтэй эрх, хүлээгдэж буй төлбөр байвал хориглоно. */
export async function requestAccountDeletion(db: Db, userId: string, now: Date = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.query("SELECT id FROM profiles WHERE id = $1 FOR UPDATE", [userId]);
    const active = await tx.query(
      "SELECT 1 FROM entitlements WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > $2 LIMIT 1",
      [userId, now],
    );
    if (active.rows.length > 0) throw new AppError("ACCOUNT_NOT_DELETABLE", 409, { reason: "active_entitlement" });
    const pending = await tx.query(
      "SELECT 1 FROM orders WHERE user_id = $1 AND status IN ('AWAITING_PAYMENT','SUBMITTED','UNDER_REVIEW','REFUND_REQUESTED','REFUND_APPROVED') LIMIT 1",
      [userId],
    );
    if (pending.rows.length > 0) throw new AppError("ACCOUNT_NOT_DELETABLE", 409, { reason: "pending_order" });
    const anonEmail = `deleted+${userId}@deleted.invalid`;
    await tx.query(
      `UPDATE profiles SET status = 'DELETED', deletion_requested_at = $2, email = $3, email_lower = $3, phone = NULL, name = 'Устгасан хэрэглэгч',
              avatar_url = NULL, totp_enabled_at = NULL, totp_secret_enc = NULL, updated_at = now() WHERE id = $1`,
      [userId, now, anonEmail],
    );
    await tx.query("UPDATE user_sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL", [userId, now]);
    await tx.query("UPDATE user_devices SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL", [userId, now]);
    await tx.query("UPDATE playback_sessions SET status = 'REVOKED', ended_at = $2, end_reason = 'ACCOUNT_DELETED' WHERE user_id = $1 AND status = 'ACTIVE'", [userId, now]);
    await recordSecurityEvent(tx, { userId, eventType: "ACCOUNT_DELETED", severity: "HIGH", meta: {} });
  });
}

type GiftRow = {
  id: string; code: string; order_id: string | null; type: "SINGLE_MOVIE" | "PREMIUM"; movie_id: string | null;
  duration_days: number; amount_mnt: number; status: string; expires_at: string | null; redeemed_by: string | null; created_at: string;
};

/** Бэлгийн кодыг ашиглаж, хүлээн авагчид эрх олгоно. */
export async function redeemGiftCode(db: Db, userId: string, rawCode: string, now: Date = new Date()): Promise<{ type: "SINGLE_MOVIE" | "PREMIUM"; durationDays: number; expiresAt: string | null }> {
  const code = rawCode.trim().toUpperCase();
  if (!/^GIFT-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) throw new AppError("GIFT_INVALID", 400);
  return db.transaction(async (tx) => {
    const res = await tx.query<GiftRow>("SELECT * FROM gift_codes WHERE code = $1 FOR UPDATE", [code]);
    const gift = res.rows[0];
    if (!gift) throw new AppError("GIFT_INVALID", 400);
    if (gift.status === "REDEEMED") throw new AppError("GIFT_ALREADY_REDEEMED", 409);
    if (gift.status !== "ACTIVE") throw new AppError("GIFT_INVALID", 400);
    if (gift.expires_at && new Date(gift.expires_at).getTime() <= now.getTime()) {
      await tx.query("UPDATE gift_codes SET status = 'EXPIRED' WHERE id = $1", [gift.id]);
      throw new AppError("GIFT_EXPIRED", 409);
    }
    if (gift.order_id) {
      const buyer = await tx.query<{ user_id: string }>("SELECT user_id FROM orders WHERE id = $1", [gift.order_id]);
      if (buyer.rows[0]?.user_id === userId) throw new AppError("GIFT_OWN_PURCHASE", 400);
    }
    const order = await createComplimentaryOrder(
      tx,
      {
        userId, type: gift.type, movieId: gift.movie_id, durationDays: gift.duration_days,
        source: "GIFT_REDEMPTION", actorId: userId, note: `gift:${gift.code}`,
      },
      now,
    );
    const ent = await grantEntitlementForOrder(tx, order as OrderRow, now);
    await tx.query(
      "UPDATE gift_codes SET status = 'REDEEMED', redeemed_by = $2, redeemed_at = $3 WHERE id = $1",
      [gift.id, userId, now],
    );
    await tx.query("INSERT INTO gift_redemptions(gift_code_id, user_id, entitlement_id, redeemed_at) VALUES ($1,$2,$3,$4)", [gift.id, userId, ent.id, now]);
    await createNotification(tx, userId, {
      type: "GIFT", title: "Бэлгийн эрх идэвхжлээ",
      body: gift.type === "PREMIUM" ? `${gift.duration_days} хоногийн PREMIUM эрх таны бүртгэлд нэмэгдлээ.` : `Бэлгийн киноны эрх ${gift.duration_days} хоногийн турш идэвхтэй.`,
      link: "/account/subscription",
    });
    return { type: gift.type, durationDays: gift.duration_days, expiresAt: ent.expires_at };
  });
}

export async function listOwnGiftCodes(db: Db, userId: string) {
  const res = await db.query<GiftRow & { order_number: string | null; movie_title: string | null }>(
    `SELECT g.*, o.order_number, m.title AS movie_title
     FROM gift_codes g LEFT JOIN orders o ON o.id = g.order_id LEFT JOIN movies m ON m.id = g.movie_id
     WHERE o.user_id = $1 OR g.redeemed_by = $1 ORDER BY g.created_at DESC`,
    [userId],
  );
  return res.rows.map((g) => ({
    id: g.id, code: g.code, type: g.type, durationDays: g.duration_days, amountMnt: g.amount_mnt, status: g.status,
    expiresAt: g.expires_at, createdAt: g.created_at, orderNumber: g.order_number, movieTitle: g.movie_title,
    redeemedByMe: g.redeemed_by === userId,
  }));
}

export async function getReferralSummary(db: Db, userId: string) {
  const me = await db.query<{ referral_code: string | null }>("SELECT referral_code FROM profiles WHERE id = $1", [userId]);
  const referred = await db.query<{ status: string; created_at: string; qualified_at: string | null; name: string }>(
    `SELECT r.status, r.created_at, r.qualified_at, p.name FROM referrals r JOIN profiles p ON p.id = r.referred_user_id
     WHERE r.referrer_id = $1 ORDER BY r.created_at DESC`,
    [userId],
  );
  const rewards = await db.query<{ reward_type: string; value: number; note: string | null; created_at: string }>(
    "SELECT reward_type, value, note, created_at FROM referral_rewards WHERE user_id = $1 ORDER BY created_at DESC",
    [userId],
  );
  return {
    code: me.rows[0]?.referral_code ?? null,
    referred: referred.rows.map((r) => ({ status: r.status, createdAt: r.created_at, qualifiedAt: r.qualified_at, name: r.name })),
    rewards: rewards.rows,
  };
}

export async function writeAccountAudit(db: Db, input: { userId: string; action: string; summary: string; before?: unknown; after?: unknown }): Promise<void> {
  await writeAudit(db, {
    actorId: input.userId, actorRole: "USER", action: input.action, entityType: "profile", entityId: input.userId,
    summary: input.summary, before: input.before, after: input.after,
  });
}
