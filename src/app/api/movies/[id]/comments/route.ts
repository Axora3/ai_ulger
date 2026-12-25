import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { currentAuth, requireUser } from "@/server/auth";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

const schema = z.object({ body: z.string().trim().min(1).max(2000), hasSpoiler: z.boolean().optional() });

async function listComments(movieId: string) {
  const db = await getDb();
  const res = await db.query<{ id: string; body: string; has_spoiler: boolean; created_at: string; name: string; user_id: string }>(
    `SELECT c.id, c.body, c.has_spoiler, c.created_at, p.name, c.user_id
     FROM comments c JOIN profiles p ON p.id = c.user_id
     WHERE c.movie_id = $1 AND c.status = 'VISIBLE' ORDER BY c.created_at DESC LIMIT 100`,
    [movieId],
  );
  return res.rows;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("MOVIE_NOT_FOUND", 404);
    return ok({ comments: await listComments(id) });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("MOVIE_NOT_FOUND", 404);
    enforceRateLimit(`comment:${auth.user.id}`, 10, 10 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const mv = await db.query("SELECT 1 FROM movies WHERE id = $1 AND status = 'PUBLISHED' AND deleted_at IS NULL", [id]);
    if (mv.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
    await db.query(
      "INSERT INTO comments(user_id, movie_id, body, has_spoiler) VALUES ($1,$2,$3,$4)",
      [auth.user.id, id, body.body, body.hasSpoiler ?? false],
    );
    return ok({ comments: await listComments(id) }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
