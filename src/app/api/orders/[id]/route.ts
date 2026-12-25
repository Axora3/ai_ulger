import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { currentAuth } from "@/server/auth";
import { AppError } from "@/server/errors";
import { hasPermission, isStaffRole } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await currentAuth();
    if (!auth) throw new AppError("UNAUTHENTICATED", 401);
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("ORDER_NOT_FOUND", 404);
    const db = await getDb();
    const order = (await db.query(
      `SELECT o.*, m.title AS movie_title, m.slug AS movie_slug, m.poster_url AS movie_poster, m.backdrop_url AS movie_backdrop
       FROM orders o LEFT JOIN movies m ON m.id = o.movie_id WHERE o.id = $1`,
      [id],
    )).rows[0];
    if (!order) throw new AppError("ORDER_NOT_FOUND", 404);
    const isOwner = order.user_id === auth.user.id;
    const canReview = isStaffRole(auth.user.role_code) && hasPermission(auth.user.role_code, "payments.read");
    if (!isOwner && !canReview) throw new AppError("ORDER_NOT_FOUND", 404);
    const payment = (await db.query(
      `SELECT p.id, p.amount_mnt, p.method, p.bank_transaction_ref, p.sender_name, p.note, p.created_at,
              pr.id AS receipt_id, pr.original_filename, pr.mime, pr.size_bytes, pr.uploaded_at
       FROM payments p LEFT JOIN payment_receipts pr ON pr.payment_id = p.id WHERE p.order_id = $1 LIMIT 1`,
      [id],
    )).rows[0] ?? null;
    const refunds = (await db.query("SELECT id, reason, status, review_note, bank_refund_ref, requested_at, reviewed_at, refunded_at FROM refunds WHERE order_id = $1 ORDER BY requested_at DESC", [id])).rows;
    const entitlements = (await db.query("SELECT id, type, movie_id, starts_at, expires_at, revoked_at, revoke_reason FROM entitlements WHERE order_id = $1", [id])).rows;
    const reviews = (await db.query("SELECT decision, reason, created_at FROM payment_reviews WHERE order_id = $1 ORDER BY created_at DESC", [id])).rows;
    const gift = (await db.query("SELECT code, status, expires_at, redeemed_at FROM gift_codes WHERE order_id = $1", [id])).rows[0] ?? null;
    return ok({ order, payment, refunds, entitlements, reviews, gift });
  } catch (err) {
    return fail(err);
  }
}
