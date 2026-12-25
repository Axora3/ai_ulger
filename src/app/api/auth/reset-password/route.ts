import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { resetPasswordWithToken } from "@/server/services/auth-service";
import { AppError } from "@/server/errors";

const schema = z.object({ token: z.string().min(10).max(300), newPassword: z.string().min(8).max(200) });

export async function POST(req: Request) {
  try {
    enforceRateLimit("reset-password", 20, 30 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const done = await resetPasswordWithToken(db, body.token, body.newPassword);
    if (!done) throw new AppError("PASSWORD_RESET_INVALID", 400);
    return ok({ reset: true });
  } catch (err) {
    return fail(err);
  }
}
