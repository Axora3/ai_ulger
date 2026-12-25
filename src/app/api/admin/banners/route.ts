import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { upsertBanner } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  title: z.string().min(1).max(200),
  subtitle: z.string().max(300).nullable().optional(),
  movie_id: z.string().uuid().nullable().optional(),
  image_url: z.string().max(500).nullable().optional(),
  cta_label: z.string().max(60).nullable().optional(),
  is_active: z.boolean().optional(),
  sort_order: z.number().int().min(0).max(10000).optional(),
  starts_at: z.string().datetime().nullable().optional(),
  ends_at: z.string().datetime().nullable().optional(),
});

export async function GET() {
  try {
    await requirePermission("banners.manage");
    const db = await getDb();
    const items = (await db.query("SELECT b.*, m.title AS movie_title, m.slug AS movie_slug FROM banners b LEFT JOIN movies m ON m.id = b.movie_id ORDER BY b.sort_order, b.created_at DESC")).rows;
    const movies = (await db.query("SELECT id, title, slug FROM movies WHERE deleted_at IS NULL AND status = 'PUBLISHED' ORDER BY title")).rows;
    return ok({ items, movies });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requirePermission("banners.manage");
    const body = await readJson(req, schema);
    return ok(await upsertBanner(await getDb(), { id: auth.user.id, role: auth.user.role_code }, body), { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
