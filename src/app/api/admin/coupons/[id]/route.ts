import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { deleteCoupon, upsertCoupon } from "@/server/services/admin-service";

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

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("coupons.manage");
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    return ok(await upsertCoupon(await getDb(), { id: auth.user.id, role: auth.user.role_code }, body, id, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("coupons.manage");
    const { id } = await ctx.params;
    return ok(await deleteCoupon(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id));
  } catch (err) {
    return fail(err);
  }
}
