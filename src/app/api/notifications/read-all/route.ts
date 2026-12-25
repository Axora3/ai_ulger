import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { requireUser } from "@/server/auth";

export async function POST() {
  try {
    const auth = await requireUser();
    const db = await getDb();
    const res = await db.query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [auth.user.id]);
    return ok({ marked: res.rowCount });
  } catch (err) {
    return fail(err);
  }
}
