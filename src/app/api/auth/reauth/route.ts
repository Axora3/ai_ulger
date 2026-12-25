import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { requireStaff, setReauthCookie } from "@/server/auth";
import { makeReauthToken, verifyPasswordForUser } from "@/server/services/auth-service";
import { decryptSecret } from "@/server/crypto";
import { verifyTotpStep } from "@/server/totp";
import { AppError } from "@/server/errors";
import { recordSecurityEvent } from "@/server/audit";

const schema = z.object({ password: z.string().min(1).max(200), totpCode: z.string().max(10).optional().nullable() });

/** Админ мэдрэмтгий үйлдлийн өмнөх reauth: нууц үг + TOTP (15 минут хүчинтэй). */
export async function POST(req: Request) {
  try {
    const auth = await requireStaff();
    enforceRateLimit(`reauth:${auth.user.id}`, 10, 10 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const okPw = await verifyPasswordForUser(db, auth.user.id, body.password);
    if (!okPw) throw new AppError("CURRENT_PASSWORD_INVALID", 400);
    if (!auth.user.totp_enabled_at || !auth.user.totp_secret_enc) throw new AppError("TOTP_NOT_ENROLLED", 403);
    const { ok: totpOk, step } = verifyTotpStep(decryptSecret(auth.user.totp_secret_enc), body.totpCode ?? "");
    const lastStep = Number(auth.user.totp_last_step ?? 0);
    if (!totpOk || step <= lastStep) {
      await recordSecurityEvent(db, { userId: auth.user.id, eventType: "REAUTH_FAILED", severity: "MEDIUM" });
      throw new AppError("TOTP_INVALID", 401);
    }
    await db.query("UPDATE profiles SET totp_last_step = $1 WHERE id = $2", [step, auth.user.id]);
    const res = ok({ reauthenticated: true, validForMinutes: 15 });
    setReauthCookie(res, makeReauthToken(auth.user.id));
    return res;
  } catch (err) {
    return fail(err);
  }
}
