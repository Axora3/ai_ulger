import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission, requireReauth } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { updatePlanPricing } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  price_mnt: z.number().int().min(0).max(10_000_000),
  duration_days: z.number().int().min(1).max(365),
  is_active: z.boolean().optional(),
  is_visible: z.boolean().optional(),
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(1000).optional(),
});

export async function PATCH(req: Request, ctx: { params: Promise<{ code: string }> }) {
  try {
    const auth = await requirePermission("plans.manage");
    await requireReauth(auth);
    const { code } = await ctx.params;
    const body = await readJson(req, schema);
    const db = await getDb();
    return ok(await updatePlanPricing(db, { id: auth.user.id, role: auth.user.role_code }, code, body, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}
