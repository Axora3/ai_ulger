import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { requireUser } from "@/server/auth";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    const db = await getDb();
    await db.query("UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL", [id, auth.user.id]);
    return ok({ read: true });
  } catch (err) {
    return fail(err);
  }
}
