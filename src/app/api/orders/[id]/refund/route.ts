import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { requestRefund } from "@/server/services/payments-service";
import { AppError } from "@/server/errors";

const schema = z.object({ reason: z.string().trim().min(3).max(500) });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("ORDER_NOT_FOUND", 404);
    enforceRateLimit(`refund-request:${auth.user.id}`, 10, 60 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const result = await requestRefund(db, auth.user.id, id, body.reason);
    return ok(result, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
