import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { cancelMediaJob } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("media.process");
    const { id } = await ctx.params;
    return ok(await cancelMediaJob(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id));
  } catch (err) {
    return fail(err);
  }
}
