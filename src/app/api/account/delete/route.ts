import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { clearSessionCookies, requireUser } from "@/server/auth";
import { requestAccountDeletion } from "@/server/services/account-service";
import { verifyPasswordForUser } from "@/server/services/auth-service";
import { AppError } from "@/server/errors";

const schema = z.object({ password: z.string().min(1).max(200), confirm: z.literal("УСТГАХ") });

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    const body = await readJson(req, schema);
    const db = await getDb();
    if (!(await verifyPasswordForUser(db, auth.user.id, body.password))) throw new AppError("CURRENT_PASSWORD_INVALID", 400);
    await requestAccountDeletion(db, auth.user.id);
    const res = ok({ deleted: true });
    clearSessionCookies(res);
    return res;
  } catch (err) {
    return fail(err);
  }
}
