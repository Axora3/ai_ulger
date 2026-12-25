import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";

export const dynamic = "force-dynamic";

const schema = z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(300).optional().nullable(), isPublic: z.boolean().optional() });

export async function GET() {
  try {
    const auth = await requireUser();
    const db = await getDb();
    const lists = await db.query(
      `SELECT pl.id, pl.name, pl.description, pl.is_public, pl.created_at,
              COALESCE(jsonb_agg(jsonb_build_object('movieId', m.id, 'title', m.title, 'slug', m.slug, 'posterUrl', m.poster_url, 'addedAt', pi.added_at) ORDER BY pi.added_at DESC) FILTER (WHERE m.id IS NOT NULL), '[]'::jsonb) AS items
       FROM playlists pl LEFT JOIN playlist_items pi ON pi.playlist_id = pl.id LEFT JOIN movies m ON m.id = pi.movie_id AND m.deleted_at IS NULL
       WHERE pl.user_id = $1 GROUP BY pl.id ORDER BY pl.created_at DESC`,
      [auth.user.id],
    );
    return ok({ playlists: lists.rows });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    const body = await readJson(req, schema);
    const db = await getDb();
    const cnt = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM playlists WHERE user_id = $1", [auth.user.id]);
    if (Number(cnt.rows[0].c) >= 30) return fail(new (await import("@/server/errors")).AppError("CONFLICT", 409, { reason: "playlist_limit" }));
    const ins = await db.query("INSERT INTO playlists(user_id, name, description, is_public) VALUES ($1,$2,$3,$4) RETURNING id, name, description, is_public, created_at", [
      auth.user.id, body.name, body.description?.trim() || null, body.isPublic ?? false,
    ]);
    return ok({ playlist: ins.rows[0] }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
