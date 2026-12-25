import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { deleteBanner, upsertBanner } from "@/server/services/admin-service";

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

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("banners.manage");
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    return ok(await upsertBanner(await getDb(), { id: auth.user.id, role: auth.user.role_code }, body, id));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("banners.manage");
    const { id } = await ctx.params;
    return ok(await deleteBanner(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id));
  } catch (err) {
    return fail(err);
  }
}
