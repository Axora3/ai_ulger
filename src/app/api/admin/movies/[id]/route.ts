import crypto from "node:crypto";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { movieSchema } from "@/server/admin-validation";
import { archiveMovie, getAdminMovie, updateMovie } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const updateSchema = movieSchema.partial();

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission("movies.read");
    const { id } = await ctx.params;
    return ok(await getAdminMovie(await getDb(), id));
  } catch (err) {
    return fail(err);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("movies.write");
    const { id } = await ctx.params;
    const body = await readJson(req, updateSchema);
    const db = await getDb();
    return ok(await updateMovie(db, { id: auth.user.id, role: auth.user.role_code }, id, body, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("movies.write");
    const { id } = await ctx.params;
    const db = await getDb();
    return ok(await archiveMovie(db, { id: auth.user.id, role: auth.user.role_code }, id, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}
