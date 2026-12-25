import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { listAdminReports } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requirePermission("comments.moderate");
    return ok(await listAdminReports(await getDb()));
  } catch (err) {
    return fail(err);
  }
}
