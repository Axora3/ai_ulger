import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { listAdminPlans } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requirePermission("plans.manage");
    return ok({ items: await listAdminPlans(await getDb()) });
  } catch (err) {
    return fail(err);
  }
}
