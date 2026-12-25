import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { verifyEmailWithToken } from "@/server/services/auth-service";
import { AppError } from "@/server/errors";

const schema = z.object({ token: z.string().min(10).max(300) });

export async function POST(req: Request) {
  try {
    const body = await readJson(req, schema);
    const db = await getDb();
    const done = await verifyEmailWithToken(db, body.token);
    if (!done) throw new AppError("VALIDATION_ERROR", 400, { reason: "expired_or_invalid_token" });
    return ok({ verified: true });
  } catch (err) {
    return fail(err);
  }
}
