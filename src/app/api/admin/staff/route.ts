import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { listStaff } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requirePermission("roles.manage");
    return ok({ items: await listStaff(await getDb()) });
  } catch (err) {
    return fail(err);
  }
}
