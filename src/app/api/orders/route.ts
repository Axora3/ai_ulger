import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { createOrder } from "@/server/services/payments-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  type: z.enum(["SINGLE_MOVIE", "PREMIUM"]),
  movieId: z.string().uuid().optional().nullable(),
  purpose: z.enum(["SELF", "GIFT"]).optional(),
  couponCode: z.string().max(40).optional().nullable(),
  idempotencyKey: z.string().min(8).max(80).optional().nullable(),
});

export async function GET() {
  try {
    const auth = await requireUser();
    const db = await getDb();
    const res = await db.query(
      `SELECT o.*, m.title AS movie_title, m.slug AS movie_slug, m.poster_url AS movie_poster,
              p.bank_transaction_ref, p.sender_name, p.created_at AS payment_submitted_at,
              (SELECT storage_key FROM payment_receipts pr WHERE pr.order_id = o.id ORDER BY pr.uploaded_at DESC LIMIT 1) AS receipt_key,
              (SELECT status FROM refunds rf WHERE rf.order_id = o.id ORDER BY rf.requested_at DESC LIMIT 1) AS refund_status
       FROM orders o
       LEFT JOIN movies m ON m.id = o.movie_id
       LEFT JOIN payments p ON p.order_id = o.id
       WHERE o.user_id = $1 ORDER BY o.created_at DESC LIMIT 100`,
      [auth.user.id],
    );
    return ok({ orders: res.rows.map((o) => ({ ...o, receipt_key: undefined, hasReceipt: Boolean(o.receipt_key) })) });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    enforceRateLimit(`create-order:${auth.user.id}`, 20, 10 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const result = await createOrder(db, auth.user.id, body);
    return ok(result, { status: result.reused ? 200 : 201 });
  } catch (err) {
    return fail(err);
  }
}
