import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { currentAuth } from "@/server/auth";
import { AppError } from "@/server/errors";

const schema = z.object({
  category: z.enum(["PLAYBACK", "SUBTITLE", "CONTENT", "COPYRIGHT", "OTHER"]),
  description: z.string().trim().min(5).max(1000),
  episodeId: z.string().uuid().optional().nullable(),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await currentAuth();
    if (!auth) throw new AppError("UNAUTHENTICATED", 401);
    const { id } = await ctx.params;
    enforceRateLimit(`content-report:${auth.user.id}`, 10, 60 * 60_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const mv = await db.query("SELECT 1 FROM movies WHERE id = $1 AND deleted_at IS NULL", [id]);
    if (mv.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
    await db.query(
      "INSERT INTO content_reports(user_id, movie_id, episode_id, category, description) VALUES ($1,$2,$3,$4,$5)",
      [auth.user.id, id, body.episodeId ?? null, body.category, body.description],
    );
    return ok({ reported: true }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
