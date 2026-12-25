import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { AppError } from "@/server/errors";
import { deleteEpisode, upsertEpisode } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  seasonNumber: z.number().int().min(1).max(100),
  episodeNumber: z.number().int().min(1).max(1000),
  title: z.string().min(1).max(200),
  description: z.string().max(3000).optional(),
  duration_seconds: z.number().int().min(0).max(200000).nullable().optional(),
  is_free: z.boolean().optional(),
  intro_start_seconds: z.number().int().min(0).nullable().optional(),
  intro_end_seconds: z.number().int().min(0).nullable().optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "HIDDEN"]).optional(),
});

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("episodes.write");
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    const db = await getDb();
    const ep = (await db.query<{ movie_id: string }>("SELECT movie_id FROM episodes WHERE id = $1", [id])).rows[0];
    if (!ep) throw new AppError("NOT_FOUND", 404);
    return ok(await upsertEpisode(db, { id: auth.user.id, role: auth.user.role_code }, ep.movie_id, body, id, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("episodes.write");
    const { id } = await ctx.params;
    return ok(await deleteEpisode(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}
