import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { createTag, upsertGenre } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const genreSchema = z.object({
  slug: z.string().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().min(1).max(100),
  description: z.string().max(500).nullable().optional(),
  sort_order: z.number().int().min(0).max(10000).optional(),
});

export async function GET() {
  try {
    await requirePermission("movies.read");
    const db = await getDb();
    const genres = (await db.query("SELECT g.*, (SELECT count(*)::int FROM movie_genres mg WHERE mg.genre_id = g.id) AS movie_count FROM genres g ORDER BY g.sort_order, g.name")).rows;
    const tags = (await db.query("SELECT t.*, (SELECT count(*)::int FROM content_tags ct WHERE ct.tag_id = t.id) AS movie_count FROM tags t ORDER BY t.name")).rows;
    return ok({ genres, tags });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requirePermission("genres.write");
    const sp = new URL(req.url).searchParams;
    const db = await getDb();
    const admin = { id: auth.user.id, role: auth.user.role_code };
    if (sp.get("kind") === "tag") {
      const body = await readJson(req, z.object({ slug: z.string().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), name: z.string().min(1).max(100) }));
      return ok(await createTag(db, admin, body), { status: 201 });
    }
    const body = await readJson(req, genreSchema);
    return ok(await upsertGenre(db, admin, body, undefined, req.headers.get("x-request-id") ?? crypto.randomUUID()), { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
