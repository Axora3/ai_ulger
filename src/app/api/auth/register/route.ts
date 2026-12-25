import { z } from "zod";
import { getDb } from "@/server/db";
import { clientMeta, enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { registerUser, completeLogin, createAuthToken } from "@/server/services/auth-service";
import { setSessionCookies } from "@/server/auth";
import { appUrl } from "@/server/env";
import { sendEmail } from "@/server/providers/email";

const schema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
  referralCode: z.string().max(20).optional().nullable(),
});

export async function POST(req: Request) {
  try {
    const meta = clientMeta(req);
    enforceRateLimit(`register:${meta.ip}`, 8, 60 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const user = await registerUser(db, { ...body, referralCode: body.referralCode ?? null }, { ipHash: meta.ipHash, userAgent: meta.userAgent });
    const profile = (await db.query<import("@/server/services/auth-service").ProfileRow>("SELECT * FROM profiles WHERE id = $1", [user.id])).rows[0];
    const login = await completeLogin(db, {
      user: profile,
      deviceToken: null,
      meta: { ipHash: meta.ipHash, userAgent: meta.userAgent },
    });
    let emailStatus: "SENT" | "NOT_CONFIGURED" = "NOT_CONFIGURED";
    if (body.email) {
      const token = await createAuthToken(db, user.id, "EMAIL_VERIFY", 24 * 3600_000);
      const sent = await sendEmail({
        to: body.email,
        subject: "AI Үлгэр — имэйлээ баталгаажуулна уу",
        text: `Сайн байна уу, ${user.name}!\n\nИмэйл хаягаа баталгаажуулах холбоос:\n${appUrl()}/verify-email?token=${token}\n\nХолбоос 24 цагийн турш хүчинтэй.`,
      });
      emailStatus = sent.status;
    }
    const res = ok({ user: login.user, emailVerification: emailStatus });
    setSessionCookies(res, { sessionToken: login.sessionToken, deviceToken: login.deviceToken });
    return res;
  } catch (err) {
    return fail(err);
  }
}
