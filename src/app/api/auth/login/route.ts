import { cookies } from "next/headers";
import { z } from "zod";
import { getDb } from "@/server/db";
import { clientMeta, enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { verifyCredentials, completeLogin, type ProfileRow } from "@/server/services/auth-service";
import { setSessionCookies } from "@/server/auth";
import { COOKIES } from "@/lib/constants";

const schema = z.object({
  identifier: z.string().min(3).max(200),
  password: z.string().min(1).max(200),
  totpCode: z.string().max(10).optional().nullable(),
});

export async function POST(req: Request) {
  try {
    const meta = clientMeta(req);
    enforceRateLimit(`login-ip:${meta.ip}`, 30, 10 * 60_000);
    const body = await readJson(req, schema);
    enforceRateLimit(`login-id:${body.identifier.trim().toLowerCase()}`, 10, 10 * 60_000);
    const db = await getDb();
    const { user } = await verifyCredentials(db, {
      identifier: body.identifier,
      password: body.password,
      totpCode: body.totpCode ?? null,
      meta: { ipHash: meta.ipHash, userAgent: meta.userAgent },
    });
    const jar = await cookies();
    const login = await completeLogin(db, {
      user: user as ProfileRow,
      deviceToken: jar.get(COOKIES.DEVICE)?.value ?? null,
      meta: { ipHash: meta.ipHash, userAgent: meta.userAgent },
    });
    const res = ok({ user: login.user, deviceId: login.deviceId });
    setSessionCookies(res, { sessionToken: login.sessionToken, deviceToken: login.deviceToken });
    return res;
  } catch (err) {
    return fail(err);
  }
}
