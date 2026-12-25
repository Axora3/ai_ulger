import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { userFromEnrollToken } from "@/server/auth";
import { beginTotpEnrollment } from "@/server/services/auth-service";
import { AppError } from "@/server/errors";
import { isStaffRole } from "@/lib/permissions";

const schema = z.object({ enrollToken: z.string().min(10) });

export async function POST(req: Request) {
  try {
    enforceRateLimit("totp-enroll", 30, 10 * 60_000);
    const body = await readJson(req, schema);
    const user = await userFromEnrollToken(body.enrollToken);
    if (!isStaffRole(user.role_code)) throw new AppError("FORBIDDEN", 403);
    if (user.totp_enabled_at) throw new AppError("CONFLICT", 409, { reason: "TOTP already enrolled" });
    const db = await getDb();
    const result = await beginTotpEnrollment(db, user.id);
    return ok(result);
  } catch (err) {
    return fail(err);
  }
}
