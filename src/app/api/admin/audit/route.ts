import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, intParam, ok, searchParams } from "@/server/http";
import { listAuditLogs } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requirePermission("audit.view");
    const sp = searchParams(req);
    const page = intParam(sp.get("page"), 1, 1, 100000);
    const pageSize = intParam(sp.get("pageSize"), 50, 1, 100);
    return ok({ ...(await listAuditLogs(await getDb(), { q: sp.get("q")?.trim() || undefined, action: sp.get("action") || undefined, limit: pageSize, offset: (page - 1) * pageSize })), page, pageSize });
  } catch (err) {
    return fail(err);
  }
}
