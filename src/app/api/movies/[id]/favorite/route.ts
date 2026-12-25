import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { requireUser } from "@/server/auth";
import { AppError } from "@/server/errors";

async function ensureMovie(id: string) {
  const db = await getDb();
  const mv = await db.query("SELECT 1 FROM movies WHERE id = $1 AND status = 'PUBLISHED' AND deleted_at IS NULL", [id]);
  if (mv.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
  return db;
}

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("MOVIE_NOT_FOUND", 404);
    const db = await ensureMovie(id);
    const existed = await db.query("SELECT 1 FROM favorites WHERE user_id = $1 AND movie_id = $2", [auth.user.id, id]);
    if (existed.rows.length > 0) {
      await db.query("DELETE FROM favorites WHERE user_id = $1 AND movie_id = $2", [auth.user.id, id]);
      return ok({ favorited: false });
    }
    await db.query("INSERT INTO favorites(user_id, movie_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [auth.user.id, id]);
    return ok({ favorited: true });
  } catch (err) {
    return fail(err);
  }
}
