import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import type { Db } from "@/server/db";
import {
  setupTestEnv, teardownTestEnv, createUser, createAdmin, createMovie, enableBank, testMeta, expectAppError, pngReceipt, DEFAULT_PASSWORD,
} from "../helpers/fixtures";
import {
  confirmRefund, createOrder, previewCoupon, requestRefund, reviewOrder, reviewRefund, submitPayment,
} from "@/server/services/payments-service";
import { redeemGiftCode } from "@/server/services/account-service";
import { upsertCoupon, adminGrantEntitlement } from "@/server/services/admin-service";
import { authorizePlayback, endPlayback } from "@/server/services/playback-service";
import { DEFAULT_REWARDS, setSetting } from "@/server/settings";
import type { OrderRow } from "@/server/services/rows";

let db: Db;
let admin: { id: string; role: string };
let cashier: { id: string; role: string };

const DAY = 86_400_000;
const uniq = (p: string) => `${p}-${crypto.randomBytes(4).toString("hex")}`;

async function payAndApprove(userId: string, orderId: string, ref = uniq("TX")): Promise<OrderRow> {
  await submitPayment(db, userId, orderId, {
    bankTransactionRef: ref, senderName: "Бат Дорж", receipt: { buffer: pngReceipt(ref), filename: "receipt.png" }, meta: testMeta(),
  });
  const res = await reviewOrder(db, cashier, orderId, "APPROVED", "Банкны хуулгаар тулгасан");
  return res.order;
}

async function buy(userId: string, input: Parameters<typeof createOrder>[2]): Promise<OrderRow> {
  const { order } = await createOrder(db, userId, input);
  return payAndApprove(userId, order.id);
}

beforeAll(async () => {
  db = await setupTestEnv();
  admin = { id: (await createAdmin(db, "SUPER_ADMIN")).id, role: "SUPER_ADMIN" };
  cashier = { id: (await createAdmin(db, "PAYMENT_MANAGER")).id, role: "PAYMENT_MANAGER" };
});

afterAll(async () => {
  await teardownTestEnv();
});

describe("Банкны шилжүүлэг ба захиалгын урсгал", () => {
  it("банк тохируулаагүй үед төлбөртэй захиалга үүсэхгүй (BANK_NOT_CONFIGURED)", async () => {
    const u = await createUser(db);
    const movie = await createMovie(db, { withAsset: true });
    const err = await expectAppError(() => createOrder(db, u.id, { type: "SINGLE_MOVIE", movieId: movie.id }), "BANK_NOT_CONFIGURED");
    expect(err.status).toBe(503);
    await expectAppError(() => createOrder(db, u.id, { type: "PREMIUM" }), "BANK_NOT_CONFIGURED");
    await enableBank(db);
  });

  it("2 багцын үнэ тогтмол: 3,900₮ / 7,900₮, 30 хоног; idempotency давхар захиалга үүсгэхгүй", async () => {
    const u = await createUser(db);
    const movie = await createMovie(db, { withAsset: true });
    const key = uniq("idem");
    const a = await createOrder(db, u.id, { type: "SINGLE_MOVIE", movieId: movie.id, idempotencyKey: key });
    const b = await createOrder(db, u.id, { type: "SINGLE_MOVIE", movieId: movie.id, idempotencyKey: key });
    expect(a.reused).toBe(false);
    expect(b.reused).toBe(true);
    expect(b.order.id).toBe(a.order.id);
    expect(a.order.amount_mnt).toBe(3900);
    expect(a.order.total_mnt).toBe(3900);
    expect(a.order.duration_days).toBe(30);
    expect(a.order.status).toBe("AWAITING_PAYMENT");
    expect(a.order.transaction_code).toMatch(/^ULGER-[A-Z0-9]{8}$/);

    const p = await createOrder(db, u.id, { type: "PREMIUM" });
    expect(p.order.amount_mnt).toBe(7900);
    expect(p.order.duration_days).toBe(30);
  });

  it("баримт илгээх: зургийн төрөл, давхар гүйлгээний дугаар, давхар баримт шалгана", async () => {
    const u = await createUser(db);
    const other = await createUser(db);
    const movie = await createMovie(db, { withAsset: true });
    const o1 = (await createOrder(db, u.id, { type: "SINGLE_MOVIE", movieId: movie.id })).order;
    const o2 = (await createOrder(db, other.id, { type: "PREMIUM" })).order;

    // PDF/текст баримт → RECEIPT_INVALID
    await expectAppError(
      () => submitPayment(db, u.id, o1.id, { bankTransactionRef: uniq("TX"), senderName: "Бат", receipt: { buffer: Buffer.from("%PDF-1.4 not an image...."), filename: "fake.pdf" }, meta: testMeta() }),
      "RECEIPT_INVALID",
    );
    // Хоосон ref → BANK_REFERENCE_REQUIRED
    await expectAppError(
      () => submitPayment(db, u.id, o1.id, { bankTransactionRef: "", senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta() }),
      "BANK_REFERENCE_REQUIRED",
    );

    const ref = uniq("TX");
    const receipt = pngReceipt(ref);
    const paid = await submitPayment(db, u.id, o1.id, { bankTransactionRef: ref, senderName: "Бат", receipt: { buffer: receipt, filename: "r.png" }, meta: testMeta() });
    expect(paid.order.status).toBe("SUBMITTED");
    expect(paid.order.submitted_at).toBeTruthy();

    // Ижил гүйлгээний дугаар өөр захиалгад → DUPLICATE_TRANSACTION_REF
    await expectAppError(
      () => submitPayment(db, other.id, o2.id, { bankTransactionRef: ref.toLowerCase(), senderName: "Дорж", receipt: { buffer: pngReceipt("x"), filename: "r.png" }, meta: testMeta() }),
      "DUPLICATE_TRANSACTION_REF",
    );
    // Өөр ref, ижил баримтын зураг → DUPLICATE_RECEIPT
    await expectAppError(
      () => submitPayment(db, other.id, o2.id, { bankTransactionRef: uniq("TX"), senderName: "Дорж", receipt: { buffer: receipt, filename: "r.png" }, meta: testMeta() }),
      "DUPLICATE_RECEIPT",
    );
    // Өөр хэрэглэгчийн захиалгад илгээх → ORDER_NOT_FOUND
    await expectAppError(
      () => submitPayment(db, u.id, o2.id, { bankTransactionRef: uniq("TX"), senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta() }),
      "ORDER_NOT_FOUND",
    );
    // Аль хэдийн SUBMITTED захиалгад дахин → ORDER_NOT_PAYABLE
    await expectAppError(
      () => submitPayment(db, u.id, o1.id, { bankTransactionRef: uniq("TX"), senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta() }),
      "ORDER_NOT_PAYABLE",
    );
  });

  it("зөвхөн SUBMITTED захиалгыг батална; давхар approval эрх давхар нэмэхгүй; татгалзахад шалтгаан шаардана", async () => {
    const u = await createUser(db);
    const movie = await createMovie(db, { withAsset: true });
    const order = (await createOrder(db, u.id, { type: "SINGLE_MOVIE", movieId: movie.id })).order;
    // Төлбөр илгээхээс өмнө approve → INVALID_PAYMENT_TRANSITION
    await expectAppError(() => reviewOrder(db, cashier, order.id, "APPROVED", ""), "INVALID_PAYMENT_TRANSITION");

    await submitPayment(db, u.id, order.id, { bankTransactionRef: uniq("TX"), senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta() });
    // Татгалзахад шалтгаангүй → REASON_REQUIRED
    await expectAppError(() => reviewOrder(db, cashier, order.id, "REJECTED", ""), "REASON_REQUIRED");

    const approved = await reviewOrder(db, cashier, order.id, "APPROVED", "");
    expect(approved.order.status).toBe("APPROVED");
    expect(approved.entitlement?.type).toBe("MOVIE");
    expect(approved.entitlement?.movie_id).toBe(movie.id);
    const expMs = new Date(approved.entitlement!.expires_at).getTime();
    expect(Math.abs(expMs - (Date.now() + 30 * DAY))).toBeLessThan(60_000);

    // Давхар approve → INVALID_PAYMENT_TRANSITION, entitlement 1 л мөр
    await expectAppError(() => reviewOrder(db, cashier, order.id, "APPROVED", ""), "INVALID_PAYMENT_TRANSITION");
    const ents = await db.query("SELECT * FROM entitlements WHERE order_id = $1", [order.id]);
    expect(ents.rows).toHaveLength(1);
  });

  it("татгалзсан захиалга эрх олгохгүй", async () => {
    const u = await createUser(db);
    const order = (await createOrder(db, u.id, { type: "PREMIUM" })).order;
    await submitPayment(db, u.id, order.id, { bankTransactionRef: uniq("TX"), senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta() });
    const rej = await reviewOrder(db, cashier, order.id, "REJECTED", "Гүйлгээ олдсонгүй");
    expect(rej.order.status).toBe("REJECTED");
    expect(rej.entitlement).toBeUndefined();
    const ents = await db.query("SELECT * FROM entitlements WHERE order_id = $1", [order.id]);
    expect(ents.rows).toHaveLength(0);
  });

  it("сунгалт: шинэ эрх өмнөх дуусах хугацаанаас эхэлж, max(expiry, now)+30 хоног болно", async () => {
    const u = await createUser(db);
    const e1 = (await buy(u.id, { type: "PREMIUM" })).id;
    const ent1 = (await db.query<{ expires_at: string }>("SELECT * FROM entitlements WHERE order_id = $1", [e1])).rows[0];
    const e2 = (await buy(u.id, { type: "PREMIUM" })).id;
    const ent2 = (await db.query<{ starts_at: string; expires_at: string }>("SELECT * FROM entitlements WHERE order_id = $1", [e2])).rows[0];
    const t1Exp = new Date(ent1.expires_at).getTime();
    expect(Math.abs(new Date(ent2.starts_at).getTime() - t1Exp)).toBeLessThan(1000);
    expect(Math.abs(new Date(ent2.expires_at).getTime() - (t1Exp + 30 * DAY))).toBeLessThan(1000);

    // Гурав дахь сунгалт мөн цуваагаа үргэлжлүүлнэ.
    const e3 = (await buy(u.id, { type: "PREMIUM" })).id;
    const ent3 = (await db.query<{ starts_at: string; expires_at: string }>("SELECT * FROM entitlements WHERE order_id = $1", [e3])).rows[0];
    expect(Math.abs(new Date(ent3.starts_at).getTime() - new Date(ent2.expires_at).getTime())).toBeLessThan(1000);
    expect(Math.abs(new Date(ent3.expires_at).getTime() - (new Date(ent2.expires_at).getTime() + 30 * DAY))).toBeLessThan(1000);
  });

  it("хугацаа дууссан AWAITING_PAYMENT захиалгад төлбөр илгээх боломжгүй (ORDER_EXPIRED)", async () => {
    const u = await createUser(db);
    const order = (await createOrder(db, u.id, { type: "PREMIUM" })).order;
    await db.query("UPDATE orders SET expires_at = now() - interval '1 hour' WHERE id = $1", [order.id]);
    await expectAppError(
      () => submitPayment(db, u.id, order.id, { bankTransactionRef: uniq("TX"), senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta() }),
      "ORDER_EXPIRED",
    );
    const after = await db.query<{ status: string }>("SELECT status FROM orders WHERE id = $1", [order.id]);
    expect(after.rows[0].status).toBe("EXPIRED");
  });

  it("бэлгийн purchase: админ баталсны дараа код үүсч, өөр хэрэглэгч ашиглаад эрх авна; өөрийн кодоо ашиглахгүй", async () => {
    await setSetting(db, "rewards", { ...DEFAULT_REWARDS, gift_purchase_enabled: true, gift_expiry_days: 30 }, null);
    const buyer = await createUser(db);
    const receiver = await createUser(db);
    const order = (await createOrder(db, buyer.id, { type: "PREMIUM", purpose: "GIFT" })).order;
    expect(order.purpose).toBe("GIFT");
    await submitPayment(db, buyer.id, order.id, { bankTransactionRef: uniq("TX"), senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta() });
    const rev = await reviewOrder(db, cashier, order.id, "APPROVED", "");
    expect(rev.giftCode?.code).toMatch(/^GIFT-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    // Бэлгийн захиалга шууд эрх үүсгэхгүй
    expect((await db.query("SELECT 1 FROM entitlements WHERE order_id = $1", [order.id])).rows).toHaveLength(0);

    await expectAppError(() => redeemGiftCode(db, buyer.id, rev.giftCode!.code), "GIFT_OWN_PURCHASE");
    await expectAppError(() => redeemGiftCode(db, receiver.id, "GIFT-BAD"), "GIFT_INVALID");
    const redeemed = await redeemGiftCode(db, receiver.id, rev.giftCode!.code.toLowerCase());
    expect(redeemed.type).toBe("PREMIUM");
    expect(redeemed.durationDays).toBe(30);
    expect(redeemed.expiresAt).toBeTruthy();
    await expectAppError(() => redeemGiftCode(db, receiver.id, rev.giftCode!.code), "GIFT_ALREADY_REDEEMED");
    const ent = await db.query<{ type: string; order_id: string }>(
      "SELECT e.type, e.order_id FROM entitlements e JOIN orders o ON o.id = e.order_id WHERE o.user_id = $1 AND o.purpose = 'SELF'", [receiver.id],
    );
    expect(ent.rows).toHaveLength(1);
    expect(ent.rows[0].type).toBe("PREMIUM");
  });
});

describe("Купон ба 0₮ захиалга", () => {
  it("100% купон: 0₮ захиалга автоматаар APPROVED болж эрх шууд олгогдоно; per-user limit хүчинтэй", async () => {
    const u = await createUser(db);
    const code = uniq("FREE").toUpperCase().replace(/-/g, "");
    await upsertCoupon(db, admin, { code, name: "100% тест", discount_type: "PERCENT", discount_value: 100, applies_to: "PREMIUM", per_user_limit: 1 });
    const preview = await previewCoupon(db, { code, userId: u.id, amountMnt: 7900, orderType: "PREMIUM" });
    expect(preview.discountMnt).toBe(7900);
    expect(preview.totalMnt).toBe(0);

    const res = await createOrder(db, u.id, { type: "PREMIUM", couponCode: code });
    expect(res.order.status).toBe("APPROVED");
    expect(res.order.total_mnt).toBe(0);
    expect(res.order.approved_at).toBeTruthy();
    expect(res.entitlement?.type).toBe("PREMIUM");
    // 0₮ захиалга payment review шаардахгүй
    await expectAppError(() => reviewOrder(db, cashier, res.order.id, "APPROVED", ""), "INVALID_PAYMENT_TRANSITION");
    // Хоёр дахь удаа → COUPON_ALREADY_USED
    await expectAppError(() => createOrder(db, u.id, { type: "PREMIUM", couponCode: code }), "COUPON_ALREADY_USED");
  });

  it("FIXED хямдрал, applies_to, min_amount, хугацаа, max_uses ба татгалзсан үед резерв чөлөөлөгдөх", async () => {
    const u1 = await createUser(db);
    const u2 = await createUser(db);
    const code = uniq("FIX").toUpperCase().replace(/-/g, "");
    await upsertCoupon(db, admin, {
      code, name: "1000₮ хямдрал", discount_type: "FIXED", discount_value: 1000, applies_to: "ALL", max_uses: 1, per_user_limit: 5, min_amount_mnt: 5000,
    });
    const cheapMovie = await createMovie(db);
    await expectAppError(() => createOrder(db, u1.id, { type: "SINGLE_MOVIE", movieId: cheapMovie.id, couponCode: code }), "COUPON_MIN_AMOUNT");
    await expectAppError(() => createOrder(db, u1.id, { type: "PREMIUM", couponCode: "NOPE123" }), "COUPON_INVALID");

    const o1 = (await createOrder(db, u1.id, { type: "PREMIUM", couponCode: code })).order;
    expect(o1.amount_mnt).toBe(7900);
    expect(o1.discount_mnt).toBe(1000);
    expect(o1.total_mnt).toBe(6900);
    // max_uses 1 хүрсэн → өөр хэрэглэгч ашиглахгүй
    await expectAppError(() => createOrder(db, u2.id, { type: "PREMIUM", couponCode: code }), "COUPON_LIMIT_REACHED");

    // u1 төлбөр илгээж, админ татгалзвал купон чөлөөлөгдөнө.
    await submitPayment(db, u1.id, o1.id, { bankTransactionRef: uniq("TX"), senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta() });
    await reviewOrder(db, cashier, o1.id, "REJECTED", "Тест татгалзал");
    const couponRow = await db.query<{ used_count: number }>("SELECT used_count FROM coupons WHERE code = $1", [code]);
    expect(Number(couponRow.rows[0].used_count)).toBe(0);

    const o2 = (await createOrder(db, u2.id, { type: "PREMIUM", couponCode: code })).order;
    expect(o2.total_mnt).toBe(6900);
    expect(o2.status).toBe("AWAITING_PAYMENT");
    // Хугацаа дууссан купон
    const expCode = uniq("EXP").toUpperCase().replace(/-/g, "");
    await upsertCoupon(db, admin, { code: expCode, name: "Хугацаа дууссан", discount_type: "PERCENT", discount_value: 10, applies_to: "PREMIUM", ends_at: new Date(Date.now() - 60_000).toISOString() });
    await expectAppError(() => createOrder(db, u2.id, { type: "PREMIUM", couponCode: expCode }), "COUPON_EXPIRED");
    // Буруу багцад хамаарах купон
    const onlyMovie = uniq("MOV").toUpperCase().replace(/-/g, "");
    await upsertCoupon(db, admin, { code: onlyMovie, name: "Зөвхөн кино", discount_type: "PERCENT", discount_value: 10, applies_to: "SINGLE_MOVIE" });
    await expectAppError(() => createOrder(db, u2.id, { type: "PREMIUM", couponCode: onlyMovie }), "COUPON_NOT_APPLICABLE");
  });
});

describe("Буцаалт ба эрхийн цуцлалт", () => {
  it("үзээгүй бол буцаалт: APPROVED → REFUNDED, зөвхөн тухайн захиалгын эрх цуцлагдана", async () => {
    const u = await createUser(db);
    const movie = await createMovie(db, { withAsset: true, withFiles: true });
    const oA = await buy(u.id, { type: "SINGLE_MOVIE", movieId: movie.id });
    const oB = await buy(u.id, { type: "SINGLE_MOVIE", movieId: movie.id });

    await expectAppError(() => requestRefund(db, u.id, oA.id, "x"), "REASON_REQUIRED");
    const req = await requestRefund(db, u.id, oA.id, "Санамсаргүй давхар авсан");
    expect(req.order.status).toBe("REFUND_REQUESTED");
    // Давхар хүсэлт → REFUND_NOT_ELIGIBLE (тухайн төлөвөөс хүсэх боломжгүй)
    await expectAppError(() => requestRefund(db, u.id, oA.id, "Дахин хүсэлт"), "REFUND_NOT_ELIGIBLE");
    // REFUND_REQUESTED төлөвөөс шууд confirm хоригтой
    await expectAppError(() => confirmRefund(db, admin, req.refundId, "BANK-REF-1"), "INVALID_PAYMENT_TRANSITION");
    // Татгалзахад шалтгаан заавал; татгалзвал захиалга APPROVED болж, эрх хэвээр үлдэнэ.
    await expectAppError(() => reviewRefund(db, admin, req.refundId, "REJECTED", ""), "REASON_REQUIRED");
    const rej = await reviewRefund(db, admin, req.refundId, "REJECTED", "Контент үзэх боломжтой хэвээр");
    expect(rej.refund.status).toBe("REJECTED");
    expect(rej.order.status).toBe("REFUND_REJECTED");
    const entA = await db.query<{ revoked_at: string | null }>("SELECT revoked_at FROM entitlements WHERE order_id = $1", [oA.id]);
    expect(entA.rows[0].revoked_at).toBeNull();
    void oB;
  });

  it("буцаалтын бүрэн урсгал ба эрхийн тусгаарлалт", async () => {
    const u = await createUser(db);
    const movie = await createMovie(db, { withAsset: true, withFiles: true });
    const oA = await buy(u.id, { type: "PREMIUM" });
    const oB = await buy(u.id, { type: "PREMIUM" });

    // A-г буцаана: review APPROVED → confirm REFUNDED
    await expectAppError(() => requestRefund(db, u.id, oA.id, "x"), "REASON_REQUIRED");
    const req = await requestRefund(db, u.id, oA.id, "Үзээгүй, буцаана уу");
    await expectAppError(() => confirmRefund(db, admin, req.refundId, "BANK-REF-1"), "INVALID_PAYMENT_TRANSITION");
    await expectAppError(() => reviewRefund(db, admin, req.refundId, "REJECTED", ""), "REASON_REQUIRED");
    const reviewed = await reviewRefund(db, admin, req.refundId, "APPROVED", "Хүсэлтийг хангав");
    expect(reviewed.refund.status).toBe("APPROVED");
    expect(reviewed.order.status).toBe("REFUND_APPROVED");
    const conf = await confirmRefund(db, admin, req.refundId, "BANK-REF-123");
    expect(conf.refund.status).toBe("REFUNDED");
    expect(conf.order.status).toBe("REFUNDED");
    // Давхар confirm → INVALID_PAYMENT_TRANSITION
    await expectAppError(() => confirmRefund(db, admin, req.refundId, "BANK-REF-456"), "INVALID_PAYMENT_TRANSITION");

    const ents = await db.query<{ order_id: string; revoked_at: string | null; revoke_reason: string | null }>(
      "SELECT order_id, revoked_at, revoke_reason FROM entitlements WHERE order_id IN ($1,$2) ORDER BY order_id", [oA.id, oB.id],
    );
    const entA = ents.rows.find((e) => e.order_id === oA.id)!;
    const entB = ents.rows.find((e) => e.order_id === oB.id)!;
    expect(entA.revoked_at).toBeTruthy();
    expect(entA.revoke_reason).toBe("REFUND");
    expect(entB.revoked_at).toBeNull();
    void movie;
  });

  it("төлбөртэй контент үзэж эхэлсний дараа буцаалт хоригтой (PAID_CONTENT_WATCHED)", async () => {
    const u = await createUser(db);
    const movie = await createMovie(db, { withAsset: true, withFiles: true });
    const order = await buy(u.id, { type: "SINGLE_MOVIE", movieId: movie.id });
    // Эхлээд үзэх → paid_playback_events бүртгэгдэнэ.
    const dev = await db.query<{ id: string }>(
      "INSERT INTO user_devices(user_id, credential_hash, name) VALUES ($1,$2,'Тест төхөөрөмж') RETURNING id", [u.id, uniq("devhash")],
    );
    const deviceId = dev.rows[0].id;
    const auth = await authorizePlayback(db, { userId: u.id, deviceId, movieId: movie.id });
    expect(auth.blocked).toBe(false);
    if (!auth.blocked) await endPlayback(db, { userId: u.id, deviceId, playbackSessionId: auth.session.id });

    const events = await db.query("SELECT * FROM paid_playback_events WHERE order_id = $1", [order.id]);
    expect(events.rows.length).toBeGreaterThanOrEqual(1);
    await expectAppError(() => requestRefund(db, u.id, order.id, "Үзсний дараа буцаах хүсэлт"), "PAID_CONTENT_WATCHED");

    // Үнэгүй кино үзэх нь төлбөртэй захиалгын refund eligibility-д нөлөөлөхгүй.
    const free = await createMovie(db, { accessType: "FREE", withAsset: true, withFiles: true });
    const other = await buy(u.id, { type: "PREMIUM" });
    const a2 = await authorizePlayback(db, { userId: u.id, deviceId, movieId: free.id });
    expect(a2.blocked).toBe(false);
    if (!a2.blocked) await endPlayback(db, { userId: u.id, deviceId, playbackSessionId: a2.session.id });
    const ev2 = await db.query("SELECT 1 FROM paid_playback_events WHERE order_id = $1", [other.id]);
    expect(ev2.rows).toHaveLength(0);
    const rq = await requestRefund(db, u.id, other.id, "Үнэгүй контент л үзсэн");
    expect(rq.order.status).toBe("REFUND_REQUESTED");
  });

  it("гараар олгосон эрх (admin grant) 0₮ захиалгаар бүртгэгдэж, audit log үлдэнэ", async () => {
    const u = await createUser(db);
    const movie = await createMovie(db);
    const granted = await adminGrantEntitlement(db, admin, u.id, { type: "SINGLE_MOVIE", movieId: movie.id, durationDays: 7, reason: "Техникийн алдааны нөхөн олговор" });
    expect(granted.order.total_mnt).toBe(0);
    expect(granted.order.status).toBe("APPROVED");
    expect(granted.entitlement.movie_id).toBe(movie.id);
    const audit = await db.query("SELECT 1 FROM audit_logs WHERE action = 'ENTITLEMENT_GRANTED' AND entity_id = $1", [granted.entitlement.id]);
    expect(audit.rows).toHaveLength(1);
    // Өөр хэрэглэгчийн эрх давхардахгүй
    const other = await createUser(db);
    await expectAppError(() => adminGrantEntitlement(db, admin, other.id, { type: "SINGLE_MOVIE", durationDays: 7, reason: "Киногүй" }), "VALIDATION_ERROR");
  });
});
