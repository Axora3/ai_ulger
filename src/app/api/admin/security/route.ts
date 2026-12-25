import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, intParam, ok, searchParams } from "@/server/http";
import { listSecurityEvents } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requirePermission("security.view");
    const sp = searchParams(req);
    const page = intParam(sp.get("page"), 1, 1, 10000);
    const pageSize = intParam(sp.get("pageSize"), 50, 1, 100);
    return ok(await listSecurityEvents(await getDb(), { severity: sp.get("severity") || undefined, limit: pageSize, offset: (page - 1) * pageSize }));
  } catch (err) {
    return fail(err);
  }
}
