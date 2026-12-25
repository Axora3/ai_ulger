import { z } from "zod";
import { getDb } from "@/server/db";
import { clientMeta, enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { replaceDeviceAndLogin } from "@/server/services/auth-service";
import { setSessionCookies } from "@/server/auth";

const schema = z.object({
  identifier: z.string().min(3).max(200),
  password: z.string().min(1).max(200),
  totpCode: z.string().max(10).optional().nullable(),
  removeDeviceId: z.string().uuid(),
});

/** 3 дахь төхөөрөмжөөс нэвтрэх: нууц үг (+2FA) дахин шалгаж, сонгосон хуучин төхөөрөмжийг хасна. */
export async function POST(req: Request) {
  try {
    const meta = clientMeta(req);
    enforceRateLimit(`replace-ip:${meta.ip}`, 20, 10 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const login = await replaceDeviceAndLogin(db, {
      identifier: body.identifier,
      password: body.password,
      totpCode: body.totpCode ?? null,
      removeDeviceId: body.removeDeviceId,
      meta: { ipHash: meta.ipHash, userAgent: meta.userAgent },
    });
    const res = ok({ user: login.user, deviceId: login.deviceId });
    setSessionCookies(res, { sessionToken: login.sessionToken, deviceToken: login.deviceToken });
    return res;
  } catch (err) {
    return fail(err);
  }
}
