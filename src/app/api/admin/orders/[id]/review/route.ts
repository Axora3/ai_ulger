import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { reviewOrder } from "@/server/services/payments-service";

export const dynamic = "force-dynamic";

const schema = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), reason: z.string().max(500).optional().default("") });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("payments.review");
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    const db = await getDb();
    const result = await reviewOrder(db, { id: auth.user.id, role: auth.user.role_code }, id, body.decision, body.reason, req.headers.get("x-request-id") ?? crypto.randomUUID());
    return ok(result);
  } catch (err) {
    return fail(err);
  }
}
