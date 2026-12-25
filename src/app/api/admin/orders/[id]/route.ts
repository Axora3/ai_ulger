import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { getAdminOrderDetail } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission("payments.read");
    const { id } = await ctx.params;
    const db = await getDb();
    return ok(await getAdminOrderDetail(db, id));
  } catch (err) {
    return fail(err);
  }
}
