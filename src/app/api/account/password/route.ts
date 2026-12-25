import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { changePassword } from "@/server/services/auth-service";

const schema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(8).max(200) });

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    enforceRateLimit(`change-pw:${auth.user.id}`, 10, 15 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    await changePassword(db, auth.user.id, auth.sessionId, body.currentPassword, body.newPassword);
    return ok({ changed: true });
  } catch (err) {
    return fail(err);
  }
}
