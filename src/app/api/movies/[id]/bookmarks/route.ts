import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { AppError } from "@/server/errors";

const schema = z.object({
  positionSeconds: z.number().min(0).max(86400).optional(),
  note: z.string().max(300).optional().nullable(),
  episodeId: z.string().uuid().optional().nullable(),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("MOVIE_NOT_FOUND", 404);
    const body = await readJson(req, schema);
    const db = await getDb();
    const mv = await db.query("SELECT 1 FROM movies WHERE id = $1 AND status = 'PUBLISHED' AND deleted_at IS NULL", [id]);
    if (mv.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
    const ins = await db.query<{ id: string }>(
      "INSERT INTO bookmarks(user_id, movie_id, episode_id, position_seconds, note) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [auth.user.id, id, body.episodeId ?? null, Math.floor(body.positionSeconds ?? 0), body.note?.trim() || null],
    );
    return ok({ bookmarkId: ins.rows[0].id }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
