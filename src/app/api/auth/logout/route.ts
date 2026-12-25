import { cookies } from "next/headers";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { revokeSessionByToken } from "@/server/services/auth-service";
import { clearSessionCookies } from "@/server/auth";
import { COOKIES } from "@/lib/constants";

export async function POST() {
  try {
    const jar = await cookies();
    const token = jar.get(COOKIES.SESSION)?.value;
    if (token) {
      const db = await getDb();
      await revokeSessionByToken(db, token);
    }
    const res = ok({ loggedOut: true });
    clearSessionCookies(res);
    return res;
  } catch (err) {
    return fail(err);
  }
}
