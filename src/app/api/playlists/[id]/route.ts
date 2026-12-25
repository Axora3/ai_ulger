import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { AppError } from "@/server/errors";

const schema = z.object({ name: z.string().trim().min(1).max(80).optional(), description: z.string().trim().max(300).optional().nullable(), isPublic: z.boolean().optional() });

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    const db = await getDb();
    const cur = (await db.query("SELECT * FROM playlists WHERE id = $1 AND user_id = $2", [id, auth.user.id])).rows[0];
    if (!cur) throw new AppError("NOT_FOUND", 404);
    const upd = await db.query(
      "UPDATE playlists SET name = $3, description = $4, is_public = $5 WHERE id = $1 AND user_id = $2 RETURNING id, name, description, is_public, created_at",
      [id, auth.user.id, body.name ?? cur.name, body.description === undefined ? cur.description : (body.description?.trim() || null), body.isPublic ?? cur.is_public],
    );
    return ok({ playlist: upd.rows[0] });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    const db = await getDb();
    const res = await db.query("DELETE FROM playlists WHERE id = $1 AND user_id = $2 RETURNING id", [id, auth.user.id]);
    if (res.rows.length === 0) throw new AppError("NOT_FOUND", 404);
    return ok({ deleted: true });
  } catch (err) {
    return fail(err);
  }
}
