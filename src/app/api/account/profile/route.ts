import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { toPublicUser, type ProfileRow } from "@/server/services/auth-service";
import { writeAccountAudit } from "@/server/services/account-service";

const schema = z.object({ name: z.string().trim().min(2).max(80) });

export async function PATCH(req: Request) {
  try {
    const auth = await requireUser();
    const body = await readJson(req, schema);
    const db = await getDb();
    const before = auth.user.name;
    const upd = await db.query<ProfileRow>("UPDATE profiles SET name = $2, updated_at = now() WHERE id = $1 RETURNING *", [auth.user.id, body.name]);
    await writeAccountAudit(db, { userId: auth.user.id, action: "PROFILE_UPDATED", summary: "Нэрээ сольсон", before: { name: before }, after: { name: body.name } });
    return ok({ user: toPublicUser(upd.rows[0]) });
  } catch (err) {
    return fail(err);
  }
}
