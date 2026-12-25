import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { requireUser } from "@/server/auth";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    const db = await getDb();
    const res = await db.query("DELETE FROM bookmarks WHERE id = $1 AND user_id = $2 RETURNING id", [id, auth.user.id]);
    return ok({ deleted: res.rows.length > 0 });
  } catch (err) {
    return fail(err);
  }
}
