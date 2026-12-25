import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission, requireReauth } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { confirmRefund } from "@/server/services/payments-service";

export const dynamic = "force-dynamic";

const schema = z.object({ bankRefundRef: z.string().min(3).max(100) });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("refunds.review");
    await requireReauth(auth);
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    const db = await getDb();
    const result = await confirmRefund(db, { id: auth.user.id, role: auth.user.role_code }, id, body.bankRefundRef, req.headers.get("x-request-id") ?? crypto.randomUUID());
    return ok(result);
  } catch (err) {
    return fail(err);
  }
}
