import { getDb } from "@/server/db";
import { fail, ok, intParam } from "@/server/http";
import { requireUser } from "@/server/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const auth = await requireUser();
    const limit = intParam(new URL(req.url).searchParams.get("limit"), 30, 1, 100);
    const db = await getDb();
    const rows = await db.query("SELECT id, type, title, body, link, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2", [auth.user.id, limit]);
    const unread = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM notifications WHERE user_id = $1 AND read_at IS NULL", [auth.user.id]);
    return ok({ notifications: rows.rows, unreadCount: Number(unread.rows[0]?.c ?? 0) });
  } catch (err) {
    return fail(err);
  }
}
