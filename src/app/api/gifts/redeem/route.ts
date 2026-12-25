import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { redeemGiftCode } from "@/server/services/account-service";

const schema = z.object({ code: z.string().min(4).max(40) });

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    enforceRateLimit(`gift-redeem:${auth.user.id}`, 15, 15 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const result = await redeemGiftCode(db, auth.user.id, body.code);
    return ok(result);
  } catch (err) {
    return fail(err);
  }
}
