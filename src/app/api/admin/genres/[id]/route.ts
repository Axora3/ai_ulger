import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { deleteGenre, upsertGenre } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  slug: z.string().min(2).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().min(1).max(100),
  description: z.string().max(500).nullable().optional(),
  sort_order: z.number().int().min(0).max(10000).optional(),
});

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("genres.write");
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    return ok(await upsertGenre(await getDb(), { id: auth.user.id, role: auth.user.role_code }, body, id, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("genres.write");
    const { id } = await ctx.params;
    return ok(await deleteGenre(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id));
  } catch (err) {
    return fail(err);
  }
}
