import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission, requireReauth } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { adminGrantEntitlement } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  type: z.enum(["SINGLE_MOVIE", "PREMIUM"]),
  movieId: z.string().uuid().nullable().optional(),
  durationDays: z.number().int().min(1).max(365),
  reason: z.string().min(3).max(300),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("users.write");
    await requireReauth(auth);
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    const db = await getDb();
    return ok(await adminGrantEntitlement(db, { id: auth.user.id, role: auth.user.role_code }, id, body, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}
