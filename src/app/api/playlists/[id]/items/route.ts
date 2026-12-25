import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { AppError } from "@/server/errors";

const schema = z.object({ movieId: z.string().uuid() });

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    const db = await getDb();
    const pl = await db.query("SELECT 1 FROM playlists WHERE id = $1 AND user_id = $2", [id, auth.user.id]);
    if (pl.rows.length === 0) throw new AppError("NOT_FOUND", 404);
    const mv = await db.query("SELECT 1 FROM movies WHERE id = $1 AND status = 'PUBLISHED' AND deleted_at IS NULL", [body.movieId]);
    if (mv.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
    const cnt = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM playlist_items WHERE playlist_id = $1", [id]);
    if (Number(cnt.rows[0].c) >= 100) throw new AppError("CONFLICT", 409, { reason: "playlist_full" });
    await db.query("INSERT INTO playlist_items(playlist_id, movie_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, body.movieId]);
    return ok({ added: true }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    const movieId = new URL(req.url).searchParams.get("movieId") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(movieId)) throw new AppError("VALIDATION_ERROR", 400);
    const db = await getDb();
    const pl = await db.query("SELECT 1 FROM playlists WHERE id = $1 AND user_id = $2", [id, auth.user.id]);
    if (pl.rows.length === 0) throw new AppError("NOT_FOUND", 404);
    await db.query("DELETE FROM playlist_items WHERE playlist_id = $1 AND movie_id = $2", [id, movieId]);
    return ok({ removed: true });
  } catch (err) {
    return fail(err);
  }
}
