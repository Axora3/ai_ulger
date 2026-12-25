import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { userFromEnrollToken } from "@/server/auth";
import { confirmTotpEnrollment } from "@/server/services/auth-service";
import { AppError } from "@/server/errors";
import { isStaffRole } from "@/lib/permissions";

const schema = z.object({ enrollToken: z.string().min(10), code: z.string().min(6).max(10) });

export async function POST(req: Request) {
  try {
    enforceRateLimit("totp-confirm", 30, 10 * 60_000);
    const body = await readJson(req, schema);
    const user = await userFromEnrollToken(body.enrollToken);
    if (!isStaffRole(user.role_code)) throw new AppError("FORBIDDEN", 403);
    if (user.totp_enabled_at) throw new AppError("CONFLICT", 409);
    const db = await getDb();
    await confirmTotpEnrollment(db, user.id, body.code);
    return ok({ enrolled: true });
  } catch (err) {
    return fail(err);
  }
}
