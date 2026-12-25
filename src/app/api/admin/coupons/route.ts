import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { upsertCoupon } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  code: z.string().min(3).max(30).transform((s) => s.trim().toUpperCase()),
  name: z.string().min(1).max(120),
  discount_type: z.enum(["PERCENT", "FIXED"]),
  discount_value: z.number().int().min(1).max(10_000_000),
  applies_to: z.enum(["ALL", "SINGLE_MOVIE", "PREMIUM"]),
  max_uses: z.number().int().min(1).max(1_000_000).nullable().optional(),
  per_user_limit: z.number().int().min(1).max(100).optional(),
  min_amount_mnt: z.number().int().min(0).max(10_000_000).optional(),
  starts_at: z.string().datetime().nullable().optional(),
  ends_at: z.string().datetime().nullable().optional(),
  is_active: z.boolean().optional(),
});

export async function GET() {
  try {
    await requirePermission("coupons.manage");
    const db = await getDb();
    const items = (await db.query(
      `SELECT c.*, (SELECT count(*)::int FROM coupon_redemptions r WHERE r.coupon_id = c.id) AS redemption_count
       FROM coupons c ORDER BY c.created_at DESC LIMIT 200`,
    )).rows;
    return ok({ items });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requirePermission("coupons.manage");
    const body = await readJson(req, schema);
    const db = await getDb();
    return ok(await upsertCoupon(db, { id: auth.user.id, role: auth.user.role_code }, body, undefined, req.headers.get("x-request-id") ?? crypto.randomUUID()), { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
