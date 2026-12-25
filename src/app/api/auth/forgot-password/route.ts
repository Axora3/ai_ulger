import { z } from "zod";
import { getDb } from "@/server/db";
import { clientMeta, enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { createAuthToken } from "@/server/services/auth-service";
import { emailConfigured, appUrl } from "@/server/env";
import { sendEmail } from "@/server/providers/email";
import { AppError } from "@/server/errors";
import { normalizeEmail } from "@/lib/normalize";

const schema = z.object({ email: z.string().email().max(200) });

export async function POST(req: Request) {
  try {
    const meta = clientMeta(req);
    enforceRateLimit(`forgot:${meta.ip}`, 5, 30 * 60_000);
    const body = await readJson(req, schema);
    if (!emailConfigured()) throw new AppError("EMAIL_NOT_CONFIGURED", 503);
    const db = await getDb();
    const user = (await db.query<{ id: string; email: string | null }>("SELECT id, email FROM profiles WHERE email_lower = $1 AND status = 'ACTIVE'", [normalizeEmail(body.email)])).rows[0];
    if (user?.email) {
      const token = await createAuthToken(db, user.id, "PASSWORD_RESET", 60 * 60_000);
      const sent = await sendEmail({
        to: user.email,
        subject: "AI Үлгэр — нууц үг сэргээх",
        text: `Нууц үгээ сэргээх холбоос (1 цаг хүчинтэй):\n${appUrl()}/reset-password?token=${token}\n\nХэрэв та хүсэлт гаргаагүй бол энэ имэйлийг үл тоомсорлоно уу.`,
      });
      if (sent.status !== "SENT") throw new AppError("EMAIL_NOT_CONFIGURED", 503);
    }
    // Хэрэглэгч байгаа эсэхийг задруулахгүй.
    return ok({ sent: true });
  } catch (err) {
    return fail(err);
  }
}
