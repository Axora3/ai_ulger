import crypto from "node:crypto";
import type { Db } from "../db";
import { isUniqueViolation } from "../db";
import { AppError } from "../errors";
import { sha256Hex } from "../crypto";
import { calculateOrderTotals } from "@/lib/money";
import { addDays, formatUlaanbaatar, splitRemaining } from "@/lib/time";
import { canRequestRefundStatus, canTransition } from "@/lib/payment-state";
import { BUSINESS, RUNTIME } from "@/lib/constants";
import { getBankSettings, getRewardSettings, isBankConfigured, type BankSettings } from "../settings";
import { createNotification } from "../notifications";
import { recordSecurityEvent, writeAudit } from "../audit";
import { deleteObject, detectImageMime, putObject } from "../storage";
import {
  grantComplimentaryEntitlement,
  grantEntitlementForOrder,
  hasPaidPlaybackForOrder,
  revokeOrderEntitlement,
} from "./entitlements-service";
import type { EntitlementRow, OrderRow, PlanWithPrice } from "./rows";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function randCode(len: number): string {
  let out = "";
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return out;
}
function dateStamp(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}
export function newTransactionCode(): string {
  return `ULGER-${randCode(8)}`;
}
export function newOrderNumber(now = new Date()): string {
  return `ULG-${dateStamp(now)}-${randCode(6)}`;
}

export async function getActivePlan(db: Db, code: "SINGLE_MOVIE" | "PREMIUM"): Promise<PlanWithPrice | null> {
  const res = await db.query<PlanWithPrice>(
    `SELECT p.id AS plan_id, p.code, p.name, p.description, p.is_active, p.is_visible,
            pp.id AS price_id, pp.price_mnt, pp.duration_days
     FROM plans p
     JOIN plan_prices pp ON pp.plan_id = p.id AND pp.is_active = true
     WHERE p.code = $1 AND p.is_active = true
     ORDER BY pp.created_at DESC LIMIT 1`,
    [code],
  );
  return res.rows[0] ?? null;
}

export async function listPublicPlans(db: Db): Promise<PlanWithPrice[]> {
  const res = await db.query<PlanWithPrice & { sort_order: number }>(
    `SELECT DISTINCT ON (p.code) p.id AS plan_id, p.code, p.name, p.description, p.is_active, p.is_visible, p.sort_order,
            pp.id AS price_id, pp.price_mnt, pp.duration_days
     FROM plans p
     JOIN plan_prices pp ON pp.plan_id = p.id AND pp.is_active = true
     WHERE p.is_active = true AND p.is_visible = true
     ORDER BY p.code, pp.created_at DESC`,
  );
  return res.rows.sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code));
}

type CouponRow = {
  id: string; code: string; name: string; discount_type: "PERCENT" | "FIXED"; discount_value: number; applies_to: string;
  max_uses: number | null; used_count: number; per_user_limit: number; min_amount_mnt: number; starts_at: string | null; ends_at: string | null; is_active: boolean;
};

async function validateCoupon(
  tx: Db,
  input: { code: string; userId: string; amountMnt: number; orderType: "SINGLE_MOVIE" | "PREMIUM"; now: Date },
): Promise<{ coupon: CouponRow; discountMnt: number; totalMnt: number }> {
  const code = input.code.trim().toUpperCase();
  if (!code) throw new AppError("COUPON_INVALID", 400);
  const res = await tx.query<CouponRow>("SELECT * FROM coupons WHERE upper(code) = $1", [code]);
  const coupon = res.rows[0];
  if (!coupon || !coupon.is_active) throw new AppError("COUPON_INVALID", 400);
  const now = input.now.getTime();
  if (coupon.starts_at && new Date(coupon.starts_at).getTime() > now) throw new AppError("COUPON_INVALID", 400);
  if (coupon.ends_at && new Date(coupon.ends_at).getTime() <= now) throw new AppError("COUPON_EXPIRED", 400);
  if (coupon.applies_to !== "ALL" && coupon.applies_to !== input.orderType) throw new AppError("COUPON_NOT_APPLICABLE", 400);
  if (input.amountMnt < coupon.min_amount_mnt) throw new AppError("COUPON_MIN_AMOUNT", 400);
  if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) throw new AppError("COUPON_LIMIT_REACHED", 400);
  const used = await tx.query<{ c: string }>("SELECT count(*)::text AS c FROM coupon_redemptions WHERE coupon_id = $1 AND user_id = $2", [coupon.id, input.userId]);
  if (Number(used.rows[0]?.c ?? 0) >= coupon.per_user_limit) throw new AppError("COUPON_ALREADY_USED", 400);
  const totals = calculateOrderTotals(input.amountMnt, coupon);
  return { coupon, discountMnt: totals.discountMnt, totalMnt: totals.totalMnt };
}

/** Checkout дээр хямдралын кодыг урьдчилан шалгах (захиалга үүсгэхгүй). */
export async function previewCoupon(
  db: Db,
  input: { code: string; userId: string; amountMnt: number; orderType: "SINGLE_MOVIE" | "PREMIUM" },
): Promise<{ code: string; name: string; discountMnt: number; totalMnt: number }> {
  return db.transaction(async (tx) => {
    const r = await validateCoupon(tx, { ...input, now: new Date() });
    return { code: r.coupon.code, name: r.coupon.name, discountMnt: r.discountMnt, totalMnt: r.totalMnt };
  });
}

async function releaseCouponReservation(tx: Db, order: OrderRow): Promise<void> {
  const del = await tx.query<{ coupon_id: string }>("DELETE FROM coupon_redemptions WHERE order_id = $1 RETURNING coupon_id", [order.id]);
  if (del.rows.length > 0) {
    await tx.query("UPDATE coupons SET used_count = GREATEST(used_count - 1, 0) WHERE id = $1", [del.rows[0].coupon_id]);
  }
}

async function createGiftCodeForOrder(tx: Db, order: OrderRow, now: Date): Promise<{ id: string; code: string; expires_at: string | null }> {
  const existing = await tx.query<{ id: string; code: string; expires_at: string | null }>("SELECT id, code, expires_at FROM gift_codes WHERE order_id = $1", [order.id]);
  if (existing.rows.length > 0) return existing.rows[0];
  const rewards = await getRewardSettings(tx);
  const expiresAt = rewards.gift_expiry_days > 0 ? addDays(now, rewards.gift_expiry_days) : null;
  const code = `GIFT-${randCode(4)}-${randCode(4)}`;
  const ins = await tx.query<{ id: string; code: string; expires_at: string | null }>(
    `INSERT INTO gift_codes(code, order_id, type, movie_id, duration_days, amount_mnt, status, expires_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE',$7,NULL) RETURNING id, code, expires_at`,
    [code, order.id, order.type, order.movie_id, order.duration_days, order.total_mnt, expiresAt],
  );
  return ins.rows[0];
}

async function qualifyReferral(tx: Db, order: OrderRow, actorId: string | null, now: Date): Promise<void> {
  if (order.purpose !== "SELF" || order.total_mnt <= 0) return;
  const u = await tx.query<{ referred_by: string | null }>("SELECT referred_by FROM profiles WHERE id = $1", [order.user_id]);
  const referrerId = u.rows[0]?.referred_by;
  if (!referrerId || referrerId === order.user_id) return;
  const ref = await tx.query<{ id: string; status: string }>("SELECT id, status FROM referrals WHERE referred_user_id = $1", [order.user_id]);
  if (ref.rows.length === 0 || ref.rows[0].status !== "PENDING") return;
  await tx.query("UPDATE referrals SET status = 'QUALIFIED', qualified_at = $2 WHERE id = $1 AND status = 'PENDING'", [ref.rows[0].id, now]);
  const rewards = await getRewardSettings(tx);
  if (rewards.referral_enabled && rewards.referral_reward_type === "PREMIUM_DAYS" && rewards.referral_reward_value > 0 && rewards.referral_reward_value <= 365) {
    const { entitlement } = await grantComplimentaryEntitlement(
      tx,
      { userId: referrerId, type: "PREMIUM", durationDays: rewards.referral_reward_value, source: "REFERRAL_REWARD", actorId, note: `referral:${ref.rows[0].id}` },
      now,
    );
    await tx.query(
      `INSERT INTO referral_rewards(referral_id, user_id, reward_type, value, entitlement_id, issued_by, note) VALUES ($1,$2,'PREMIUM_DAYS',$3,$4,$5,$6)`,
      [ref.rows[0].id, referrerId, rewards.referral_reward_value, entitlement.id, actorId, "Найзаа урьсны урамшуулал"],
    );
    await tx.query("UPDATE referrals SET status = 'REWARDED' WHERE id = $1", [ref.rows[0].id]);
    await createNotification(tx, referrerId, {
      type: "REFERRAL",
      title: "Урилгын урамшуулал идэвхжлээ",
      body: `Таны урьсан найз худалдан авалт хийснээр ${rewards.referral_reward_value} хоногийн PREMIUM эрх нэмэгдлээ.`,
      link: "/account/subscription",
    });
  }
}

export type CreateOrderInput = {
  type: "SINGLE_MOVIE" | "PREMIUM";
  movieId?: string | null;
  purpose?: "SELF" | "GIFT";
  couponCode?: string | null;
  idempotencyKey?: string | null;
};

export async function createOrder(
  db: Db,
  userId: string,
  input: CreateOrderInput,
): Promise<{ order: OrderRow; reused: boolean; entitlement?: EntitlementRow; giftCode?: { id: string; code: string; expires_at: string | null } }> {
  const now = new Date();
  const purpose = input.purpose ?? "SELF";
  return db.transaction(async (tx) => {
    if (input.idempotencyKey) {
      const prev = await tx.query<OrderRow>("SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2", [userId, input.idempotencyKey]);
      if (prev.rows.length > 0) return { order: prev.rows[0], reused: true };
    }

    const plan = await getActivePlan(tx, input.type);
    if (!plan) throw new AppError("PLAN_NOT_AVAILABLE", 400);

    let unitPrice = plan.price_mnt;
    let durationDays = plan.duration_days;
    let movieId: string | null = null;
    let itemTitle = plan.name;

    if (input.type === "SINGLE_MOVIE") {
      if (!input.movieId) throw new AppError("VALIDATION_ERROR", 400, { field: "movieId" });
      const mv = await tx.query<{ id: string; title: string; status: string; access_type: string; is_coming_soon: boolean; price_mnt: number; deleted_at: string | null }>(
        "SELECT id, title, status, access_type, is_coming_soon, price_mnt, deleted_at FROM movies WHERE id = $1",
        [input.movieId],
      );
      const movie = mv.rows[0];
      if (!movie || movie.deleted_at || movie.status !== "PUBLISHED" || movie.is_coming_soon) throw new AppError("CONTENT_NOT_AVAILABLE", 400);
      if (movie.access_type !== "PAID") throw new AppError("MOVIE_NOT_PURCHASABLE", 400);
      if (!Number.isInteger(movie.price_mnt) || movie.price_mnt <= 0) throw new AppError("MOVIE_NOT_PURCHASABLE", 400);
      unitPrice = movie.price_mnt;
      movieId = movie.id;
      itemTitle = movie.title;
    }

    if (purpose === "GIFT") {
      const rewards = await getRewardSettings(tx);
      if (!rewards.gift_purchase_enabled) throw new AppError("GIFT_PURCHASE_DISABLED", 400);
    }

    let discountMnt = 0;
    let totalMnt = unitPrice;
    let coupon: CouponRow | null = null;
    if (input.couponCode) {
      const result = await validateCoupon(tx, { code: input.couponCode, userId, amountMnt: unitPrice, orderType: input.type, now });
      coupon = result.coupon;
      discountMnt = result.discountMnt;
      totalMnt = result.totalMnt;
    }

    const bank: BankSettings = await getBankSettings(tx);
    if (totalMnt > 0 && !isBankConfigured(bank)) throw new AppError("BANK_NOT_CONFIGURED", 503);

    const zeroTotal = totalMnt === 0;
    const status = zeroTotal ? "APPROVED" : "AWAITING_PAYMENT";
    const expiresAt = addDays(now, RUNTIME.ORDER_PAYMENT_WINDOW_HOURS / 24);
    const transactionCode = newTransactionCode();
    const orderNumber = newOrderNumber(now);
    const priceSnapshot = {
      unit_price_mnt: unitPrice,
      discount_mnt: discountMnt,
      total_mnt: totalMnt,
      coupon_code: coupon?.code ?? null,
      plan_code: plan.code,
      plan_price_id: plan.price_id,
      plan_name: plan.name,
      unit_price_basis: input.type === "SINGLE_MOVIE" ? "MOVIE_PRICE" : "PLAN_PRICE",
      locked_at: now.toISOString(),
    };

    let order: OrderRow;
    try {
      const ins = await tx.query<OrderRow>(
        `INSERT INTO orders(order_number, user_id, type, plan_id, movie_id, status, amount_mnt, discount_mnt, total_mnt, transaction_code, purpose, duration_days,
                             price_snapshot, bank_snapshot, coupon_id, coupon_code, idempotency_key, expires_at, approved_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16,$17,$18,$19) RETURNING *`,
        [
          orderNumber, userId, input.type, plan.plan_id, movieId, status, unitPrice, discountMnt, totalMnt, transactionCode, purpose, durationDays,
          JSON.stringify(priceSnapshot), JSON.stringify(bank), coupon?.id ?? null, coupon?.code ?? null, input.idempotencyKey ?? null,
          expiresAt, zeroTotal ? now : null,
        ],
      );
      order = ins.rows[0];
    } catch (err) {
      if (isUniqueViolation(err) && input.idempotencyKey) {
        const prev = await tx.query<OrderRow>("SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2", [userId, input.idempotencyKey]);
        if (prev.rows.length > 0) return { order: prev.rows[0], reused: true };
      }
      throw err;
    }

    await tx.query(
      `INSERT INTO order_items(order_id, item_type, movie_id, plan_id, title, unit_price_mnt, quantity, total_mnt)
       VALUES ($1,$2,$3,$4,$5,$6,1,$7)`,
      [order.id, input.type === "SINGLE_MOVIE" ? "MOVIE" : "PLAN", movieId, plan.plan_id, itemTitle, unitPrice, unitPrice],
    );

    if (coupon) {
      const reserved = await tx.query(
        "UPDATE coupons SET used_count = used_count + 1 WHERE id = $1 AND is_active = true AND (max_uses IS NULL OR used_count < max_uses) RETURNING used_count",
        [coupon.id],
      );
      if (reserved.rows.length === 0) throw new AppError("COUPON_LIMIT_REACHED", 400);
      await tx.query("INSERT INTO coupon_redemptions(coupon_id, user_id, order_id, discount_mnt) VALUES ($1,$2,$3,$4)", [coupon.id, userId, order.id, discountMnt]);
    }

    if (zeroTotal) {
      if (purpose === "GIFT") {
        const giftCode = await createGiftCodeForOrder(tx, order, now);
        await createNotification(tx, userId, {
          type: "GIFT", title: "Бэлгийн эрх бэлэн боллоо",
          body: `Бэлгийн код: ${giftCode.code}. Хүлээн авагчдаа илгээгээрэй.`, link: "/account/gifts",
        });
        return { order, reused: false, giftCode };
      }
      const entitlement = await grantEntitlementForOrder(tx, order, now);
      await createNotification(tx, userId, {
        type: "PAYMENT", title: "Худалдан авалт баталгаажлаа",
        body: `${itemTitle} — эрх ${formatUlaanbaatar(entitlement.expires_at)} хүртэл идэвхтэй.`,
        link: "/account/subscription",
      });
      return { order, reused: false, entitlement };
    }
    return { order, reused: false };
  });
}

export type ReceiptInput = { buffer: Buffer; filename: string };

/** Захиалгад төлбөрийн мэдээлэл, баримт хавсаргаж илгээх. */
export async function submitPayment(
  db: Db,
  userId: string,
  orderId: string,
  input: { bankTransactionRef: string; senderName: string; note?: string | null; receipt: ReceiptInput; meta?: { ipHash: string | null; userAgent: string } },
): Promise<{ order: OrderRow }> {
  const now = new Date();
  const pre = await db.query<OrderRow>("SELECT * FROM orders WHERE id = $1 AND user_id = $2", [orderId, userId]);
  if (pre.rows.length === 0) throw new AppError("ORDER_NOT_FOUND", 404);
  const preOrder = pre.rows[0];

  if (preOrder.status === "AWAITING_PAYMENT" && new Date(preOrder.expires_at).getTime() <= now.getTime()) {
    await db.transaction(async (tx) => {
      const locked = await tx.query<OrderRow>("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
      if (locked.rows[0]?.status === "AWAITING_PAYMENT" && new Date(locked.rows[0].expires_at).getTime() <= now.getTime()) {
        await tx.query("UPDATE orders SET status = 'EXPIRED', updated_at = now() WHERE id = $1", [orderId]);
        await releaseCouponReservation(tx, locked.rows[0]);
      }
    });
    throw new AppError("ORDER_EXPIRED", 410);
  }
  if (preOrder.status !== "AWAITING_PAYMENT") throw new AppError("ORDER_NOT_PAYABLE", 409, { status: preOrder.status });

  const bankRef = (input.bankTransactionRef ?? "").trim().toUpperCase();
  const senderName = (input.senderName ?? "").trim();
  if (bankRef.length < 4 || bankRef.length > 100 || !/^[A-Z0-9\-_/ ]+$/.test(bankRef)) throw new AppError("BANK_REFERENCE_REQUIRED", 400);
  if (senderName.length < 2 || senderName.length > 100) throw new AppError("VALIDATION_ERROR", 400, { field: "senderName" });
  const note = (input.note ?? "").trim().slice(0, 500);

  const receipt = input.receipt;
  if (!receipt || !receipt.buffer || receipt.buffer.length === 0) throw new AppError("RECEIPT_REQUIRED", 400);
  if (receipt.buffer.length > RUNTIME.MAX_RECEIPT_BYTES) throw new AppError("RECEIPT_INVALID", 400, { reason: "too large" });
  const mime = detectImageMime(receipt.buffer);
  if (!mime) throw new AppError("RECEIPT_INVALID", 400, { reason: "unsupported image type" });
  const ext = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
  const digest = sha256Hex(receipt.buffer);

  const dupRef = await db.query("SELECT 1 FROM payments WHERE upper(bank_transaction_ref) = $1", [bankRef]);
  if (dupRef.rows.length > 0) throw new AppError("DUPLICATE_TRANSACTION_REF", 409);
  const dupReceipt = await db.query("SELECT 1 FROM payment_receipts WHERE sha256 = $1", [digest]);
  if (dupReceipt.rows.length > 0) throw new AppError("DUPLICATE_RECEIPT", 409);

  const storageKey = `private/receipts/${orderId}/${crypto.randomUUID()}.${ext}`;
  await putObject(storageKey, receipt.buffer);

  try {
    return await db.transaction(async (tx) => {
      const locked = await tx.query<OrderRow>("SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE", [orderId, userId]);
      if (locked.rows.length === 0) throw new AppError("ORDER_NOT_FOUND", 404);
      const order = locked.rows[0];
      if (order.status !== "AWAITING_PAYMENT") throw new AppError("ORDER_NOT_PAYABLE", 409);
      if (new Date(order.expires_at).getTime() <= now.getTime()) throw new AppError("ORDER_EXPIRED", 410);

      let paymentId: string;
      try {
        const pay = await tx.query<{ id: string }>(
          `INSERT INTO payments(order_id, user_id, amount_mnt, bank_transaction_ref, sender_name, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [order.id, userId, order.total_mnt, bankRef, senderName, note || null],
        );
        paymentId = pay.rows[0].id;
      } catch (err) {
        if (isUniqueViolation(err)) {
          const msg = String((err as Error).message ?? "");
          if (/bank_transaction_ref|idx_payments_bank_ref/i.test(msg)) throw new AppError("DUPLICATE_TRANSACTION_REF", 409);
          throw new AppError("ORDER_NOT_PAYABLE", 409);
        }
        throw err;
      }
      try {
        await tx.query(
          `INSERT INTO payment_receipts(order_id, payment_id, storage_key, original_filename, mime, size_bytes, sha256) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [order.id, paymentId, storageKey, receipt.filename.slice(0, 200), mime, receipt.buffer.length, digest],
        );
      } catch (err) {
        if (isUniqueViolation(err)) throw new AppError("DUPLICATE_RECEIPT", 409);
        throw err;
      }
      if (!canTransition(order.status, "SUBMITTED")) throw new AppError("INVALID_PAYMENT_TRANSITION", 409);
      const updated = await tx.query<OrderRow>(
        "UPDATE orders SET status = 'SUBMITTED', submitted_at = $2, updated_at = $2 WHERE id = $1 RETURNING *",
        [order.id, now],
      );
      await recordSecurityEvent(tx, {
        userId, eventType: "PAYMENT_SUBMITTED", severity: "INFO", ipHash: input.meta?.ipHash ?? null, userAgent: input.meta?.userAgent ?? null,
        meta: { orderId: order.id, orderNumber: order.order_number },
      });
      return { order: updated.rows[0] };
    });
  } catch (err) {
    await deleteObject(storageKey).catch(() => undefined);
    throw err;
  }
}

export type ReviewResult = { order: OrderRow; entitlement?: EntitlementRow; giftCode?: { code: string } };

/** Админ төлбөрийг батлах/татгалзах. Зөвхөн SUBMITTED/UNDER_REVIEW төлөвөөс. Давхар approval эрх давхар нэмэхгүй. */
export async function reviewOrder(
  db: Db,
  admin: { id: string; role: string },
  orderId: string,
  decision: "APPROVED" | "REJECTED",
  reason: string,
  correlationId?: string | null,
): Promise<ReviewResult> {
  const cleanReason = (reason ?? "").trim();
  if (decision === "REJECTED" && cleanReason.length < 3) throw new AppError("REASON_REQUIRED", 400);
  const now = new Date();

  return db.transaction(async (tx) => {
    const res = await tx.query<OrderRow>("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (res.rows.length === 0) throw new AppError("ORDER_NOT_FOUND", 404);
    const order = res.rows[0];
    if (!["SUBMITTED", "UNDER_REVIEW"].includes(order.status)) {
      throw new AppError("INVALID_PAYMENT_TRANSITION", 409, { from: order.status, to: decision });
    }
    if (!canTransition(order.status, decision)) throw new AppError("INVALID_PAYMENT_TRANSITION", 409);

    await tx.query("UPDATE orders SET status = 'UNDER_REVIEW', updated_at = now() WHERE id = $1", [order.id]);
    await tx.query("INSERT INTO payment_reviews(order_id, reviewer_id, decision, reason) VALUES ($1,$2,$3,$4)", [order.id, admin.id, decision, cleanReason || null]);

    if (decision === "APPROVED") {
      const upd = await tx.query<OrderRow>(
        "UPDATE orders SET status = 'APPROVED', approved_at = $2, updated_at = $2 WHERE id = $1 AND status = 'UNDER_REVIEW' RETURNING *",
        [order.id, now],
      );
      const approved = upd.rows[0];
      if (!approved) throw new AppError("CONFLICT", 409);

      let entitlement: EntitlementRow | undefined;
      let giftCode: { code: string } | undefined;
      if (approved.purpose === "GIFT") {
        giftCode = await createGiftCodeForOrder(tx, approved, now);
        await createNotification(tx, approved.user_id, {
          type: "PAYMENT", title: "Төлбөр баталгаажлаа — бэлгийн эрх бэлэн",
          body: `Бэлгийн код: ${giftCode.code}. Хүлээн авагчдаа илгээгээрэй.`, link: "/account/gifts",
        });
      } else {
        entitlement = await grantEntitlementForOrder(tx, approved, now);
        const remaining = splitRemaining(entitlement.expires_at, now);
        await createNotification(tx, approved.user_id, {
          type: "PAYMENT", title: "Төлбөр баталгаажлаа",
          body: `Захиалга ${approved.order_number} баталгаажлаа. Үзэх эрх ${formatUlaanbaatar(entitlement.expires_at)} хүртэл (${remaining.days} хоног ${remaining.hours} цаг) идэвхтэй.`,
          link: "/account/subscription",
        });
        await qualifyReferral(tx, approved, admin.id, now);
      }
      await writeAudit(tx, {
        actorId: admin.id, actorRole: admin.role, action: "PAYMENT_APPROVED", entityType: "order", entityId: approved.id,
        summary: `Захиалга ${approved.order_number} баталгаажлаа`, reason: cleanReason || null,
        before: { status: order.status }, after: { status: "APPROVED", entitlementExpiresAt: entitlement?.expires_at ?? null, giftCode: giftCode?.code ?? null },
        correlationId: correlationId ?? null,
      });
      return { order: approved, entitlement, giftCode };
    }

    const upd = await tx.query<OrderRow>(
      "UPDATE orders SET status = 'REJECTED', rejected_at = $2, updated_at = $2 WHERE id = $1 AND status = 'UNDER_REVIEW' RETURNING *",
      [order.id, now],
    );
    const rejected = upd.rows[0];
    await releaseCouponReservation(tx, order);
    await createNotification(tx, rejected.user_id, {
      type: "PAYMENT", title: "Төлбөр баталгаажаагүй",
      body: `Захиалга ${rejected.order_number} татгалзагдав. Шалтгаан: ${cleanReason}`, link: `/payment-status/${rejected.id}`,
    });
    await writeAudit(tx, {
      actorId: admin.id, actorRole: admin.role, action: "PAYMENT_REJECTED", entityType: "order", entityId: rejected.id,
      summary: `Захиалга ${rejected.order_number} татгалзагдав`, reason: cleanReason,
      before: { status: order.status }, after: { status: "REJECTED" }, correlationId: correlationId ?? null,
    });
    return { order: rejected };
  });
}

/** Хугацаа дууссан AWAITING_PAYMENT захиалгуудыг EXPIRED болгож, coupon резервацийг чөлөөлнө. */
export async function expireOrders(db: Db, now: Date = new Date()): Promise<number> {
  const ids = await db.query<{ id: string }>("SELECT id FROM orders WHERE status = 'AWAITING_PAYMENT' AND expires_at <= $1", [now]);
  let count = 0;
  for (const { id } of ids.rows) {
    const changed = await db.transaction(async (tx) => {
      const res = await tx.query<OrderRow>("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [id]);
      const order = res.rows[0];
      if (!order || order.status !== "AWAITING_PAYMENT" || new Date(order.expires_at).getTime() > now.getTime()) return false;
      await tx.query("UPDATE orders SET status = 'EXPIRED', updated_at = $2 WHERE id = $1", [id, now]);
      await releaseCouponReservation(tx, order);
      await createNotification(tx, order.user_id, {
        type: "PAYMENT", title: "Захиалгын хугацаа дууссан",
        body: `${order.order_number} захиалгын төлбөр төлөх хугацаа дууссан байна. Шинэ захиалга үүсгэнэ үү.`, link: "/pricing",
      });
      return true;
    });
    if (changed) count++;
  }
  return count;
}

// ───────────────────────── Refunds ─────────────────────────
export async function requestRefund(
  db: Db,
  userId: string,
  orderId: string,
  reason: string,
  correlationId?: string | null,
): Promise<{ refundId: string; order: OrderRow }> {
  const cleanReason = (reason ?? "").trim();
  if (cleanReason.length < 3) throw new AppError("REASON_REQUIRED", 400);
  const now = new Date();
  return db.transaction(async (tx) => {
    const res = await tx.query<OrderRow>("SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE", [orderId, userId]);
    if (res.rows.length === 0) throw new AppError("ORDER_NOT_FOUND", 404);
    const order = res.rows[0];
    if (!canRequestRefundStatus(order.status)) throw new AppError("REFUND_NOT_ELIGIBLE", 409, { status: order.status });
    const active = await tx.query("SELECT 1 FROM refunds WHERE order_id = $1 AND status IN ('REQUESTED','APPROVED')", [order.id]);
    if (active.rows.length > 0) throw new AppError("REFUND_ALREADY_EXISTS", 409);
    if (order.purpose === "GIFT") {
      const gc = await tx.query<{ status: string }>("SELECT status FROM gift_codes WHERE order_id = $1", [order.id]);
      if (gc.rows[0]?.status === "REDEEMED") throw new AppError("REFUND_NOT_ELIGIBLE", 409, { reason: "gift redeemed" });
    }
    // Төлбөртэй контент үзсэн эсэхийг backend бүртгэлээр шалгана (трейлер, үнэгүй анги тооцогдохгүй).
    if (await hasPaidPlaybackForOrder(tx, order.id)) throw new AppError("PAID_CONTENT_WATCHED", 409);

    if (!canTransition(order.status, "REFUND_REQUESTED")) throw new AppError("REFUND_NOT_ELIGIBLE", 409);
    const ins = await tx.query<{ id: string }>(
      "INSERT INTO refunds(order_id, user_id, reason, status) VALUES ($1,$2,$3,'REQUESTED') RETURNING id",
      [order.id, userId, cleanReason],
    );
    const upd = await tx.query<OrderRow>(
      "UPDATE orders SET status = 'REFUND_REQUESTED', refund_requested_at = $2, updated_at = $2 WHERE id = $1 RETURNING *",
      [order.id, now],
    );
    await createNotification(tx, userId, {
      type: "REFUND", title: "Буцаалтын хүсэлт хүлээн авлаа",
      body: `${order.order_number} захиалгын буцаалтын хүсэлт админд шалгагдаж байна.`, link: "/account/payments",
    });
    await writeAudit(tx, {
      actorId: userId, actorRole: "USER", action: "REFUND_REQUESTED", entityType: "order", entityId: order.id,
      summary: "Хэрэглэгч буцаалт хүсэв", reason: cleanReason, before: { status: order.status }, after: { status: "REFUND_REQUESTED", refundId: ins.rows[0].id },
      correlationId: correlationId ?? null,
    });
    return { refundId: ins.rows[0].id, order: upd.rows[0] };
  });
}

type RefundRow = { id: string; order_id: string; user_id: string; reason: string; status: "REQUESTED" | "APPROVED" | "REJECTED" | "REFUNDED"; reviewed_by: string | null; review_note: string | null; bank_refund_ref: string | null; requested_at: string; reviewed_at: string | null; refunded_at: string | null };

export async function reviewRefund(
  db: Db,
  admin: { id: string; role: string },
  refundId: string,
  decision: "APPROVED" | "REJECTED",
  note: string,
  correlationId?: string | null,
): Promise<{ refund: RefundRow; order: OrderRow }> {
  const cleanNote = (note ?? "").trim();
  if (decision === "REJECTED" && cleanNote.length < 3) throw new AppError("REASON_REQUIRED", 400);
  const now = new Date();
  return db.transaction(async (tx) => {
    const rr = await tx.query<RefundRow>("SELECT * FROM refunds WHERE id = $1 FOR UPDATE", [refundId]);
    if (rr.rows.length === 0) throw new AppError("REFUND_NOT_FOUND", 404);
    const refund = rr.rows[0];
    if (refund.status !== "REQUESTED") throw new AppError("INVALID_PAYMENT_TRANSITION", 409, { from: refund.status, to: decision });
    const or = await tx.query<OrderRow>("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [refund.order_id]);
    const order = or.rows[0];
    const orderTo = decision === "APPROVED" ? "REFUND_APPROVED" : "REFUND_REJECTED";
    if (!order || !canTransition(order.status, orderTo)) throw new AppError("INVALID_PAYMENT_TRANSITION", 409);

    const updRefund = await tx.query<RefundRow>(
      "UPDATE refunds SET status = $2, reviewed_by = $3, review_note = $4, reviewed_at = $5 WHERE id = $1 RETURNING *",
      [refundId, decision, admin.id, cleanNote || null, now],
    );
    const updOrder = await tx.query<OrderRow>("UPDATE orders SET status = $2, updated_at = $3 WHERE id = $1 RETURNING *", [order.id, orderTo, now]);
    await createNotification(tx, order.user_id, {
      type: "REFUND",
      title: decision === "APPROVED" ? "Буцаалт зөвшөөрөгдлөө" : "Буцаалтын хүсэлт татгалзагдав",
      body: decision === "APPROVED"
        ? `${order.order_number}: Админ буцаалтыг зөвшөөрлөө. Бодит банкны буцаалт хийгдсэний дараа эцэслэн баталгаажна.`
        : `${order.order_number}: Шалтгаан: ${cleanNote}`,
      link: "/account/payments",
    });
    await writeAudit(tx, {
      actorId: admin.id, actorRole: admin.role, action: decision === "APPROVED" ? "REFUND_APPROVED" : "REFUND_REJECTED",
      entityType: "refund", entityId: refundId, summary: `Буцаалт ${decision}`, reason: cleanNote || null,
      before: { refundStatus: refund.status, orderStatus: order.status }, after: { refundStatus: decision, orderStatus: orderTo }, correlationId: correlationId ?? null,
    });
    return { refund: updRefund.rows[0], order: updOrder.rows[0] };
  });
}

/** Админ бодит банкны буцаалтыг хийсний дараа л REFUNDED төлөвт шилжинэ. */
export async function confirmRefund(
  db: Db,
  admin: { id: string; role: string },
  refundId: string,
  bankRefundRef: string,
  correlationId?: string | null,
): Promise<{ refund: RefundRow; order: OrderRow }> {
  const cleanRef = (bankRefundRef ?? "").trim();
  if (cleanRef.length < 3) throw new AppError("BANK_REFERENCE_REQUIRED", 400, { field: "bankRefundRef" });
  const now = new Date();
  return db.transaction(async (tx) => {
    const rr = await tx.query<RefundRow>("SELECT * FROM refunds WHERE id = $1 FOR UPDATE", [refundId]);
    if (rr.rows.length === 0) throw new AppError("REFUND_NOT_FOUND", 404);
    const refund = rr.rows[0];
    if (refund.status !== "APPROVED") throw new AppError("INVALID_PAYMENT_TRANSITION", 409, { from: refund.status, to: "REFUNDED" });
    const or = await tx.query<OrderRow>("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [refund.order_id]);
    const order = or.rows[0];
    if (!order || order.status !== "REFUND_APPROVED" || !canTransition(order.status, "REFUNDED")) throw new AppError("INVALID_PAYMENT_TRANSITION", 409);

    const updRefund = await tx.query<RefundRow>(
      "UPDATE refunds SET status = 'REFUNDED', refunded_at = $2, bank_refund_ref = $3 WHERE id = $1 RETURNING *",
      [refundId, now, cleanRef],
    );
    const updOrder = await tx.query<OrderRow>("UPDATE orders SET status = 'REFUNDED', refunded_at = $2, updated_at = $2 WHERE id = $1 RETURNING *", [order.id, now]);
    // Зөвхөн тухайн order-ийн эрхийг цуцална; бусад бие даасан худалдан авалтын эрх хэвээр.
    const revoked = await revokeOrderEntitlement(tx, order.id, "REFUND", now);
    await tx.query("UPDATE gift_codes SET status = 'CANCELLED' WHERE order_id = $1 AND status IN ('ACTIVE','PENDING_PAYMENT')", [order.id]);
    await createNotification(tx, order.user_id, {
      type: "REFUND", title: "Буцаалт хийгдлээ",
      body: `${order.order_number} захиалгын мөнгө буцаагдлаа. Холбогдох үзэх эрх цуцлагдсан.`, link: "/account/payments",
    });
    await writeAudit(tx, {
      actorId: admin.id, actorRole: admin.role, action: "REFUND_COMPLETED", entityType: "refund", entityId: refundId,
      summary: "Бодит банкны буцаалт баталгаажлаа", reason: cleanRef,
      before: { refundStatus: refund.status, orderStatus: order.status },
      after: { refundStatus: "REFUNDED", orderStatus: "REFUNDED", revokedEntitlements: revoked, bankRefundRef: cleanRef },
      correlationId: correlationId ?? null,
    });
    return { refund: updRefund.rows[0], order: updOrder.rows[0] };
  });
}

export const PAYMENT_DEFAULTS = { SINGLE_MOVIE_PRICE_MNT: BUSINESS.SINGLE_MOVIE_PRICE_MNT, PREMIUM_PRICE_MNT: BUSINESS.PREMIUM_PRICE_MNT };
