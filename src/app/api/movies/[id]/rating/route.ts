import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { AppError } from "@/server/errors";

const schema = z.object({ score: z.number().int().min(1).max(10) });

async function movieStats(id: string) {
  const db = await getDb();
  const r = await db.query<{ avg: string; c: string }>("SELECT COALESCE(avg(score),0)::text AS avg, count(*)::text AS c FROM ratings WHERE movie_id = $1", [id]);
  return { ratingAvg: Math.round(Number(r.rows[0]?.avg ?? 0) * 10) / 10, ratingCount: Number(r.rows[0]?.c ?? 0) };
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("MOVIE_NOT_FOUND", 404);
    const body = await readJson(req, schema);
    const db = await getDb();
    const mv = await db.query("SELECT 1 FROM movies WHERE id = $1 AND status = 'PUBLISHED' AND deleted_at IS NULL", [id]);
    if (mv.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
    await db.query(
      `INSERT INTO ratings(user_id, movie_id, score) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, movie_id) DO UPDATE SET score = EXCLUDED.score, updated_at = now()`,
      [auth.user.id, id, body.score],
    );
    return ok({ score: body.score, ...(await movieStats(id)) });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("MOVIE_NOT_FOUND", 404);
    const db = await getDb();
    await db.query("DELETE FROM ratings WHERE user_id = $1 AND movie_id = $2", [auth.user.id, id]);
    return ok({ score: null, ...(await movieStats(id)) });
  } catch (err) {
    return fail(err);
  }
}
