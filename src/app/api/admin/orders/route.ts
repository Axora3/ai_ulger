import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, intParam, ok, searchParams } from "@/server/http";
import { listAdminOrders } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requirePermission("payments.read");
    const db = await getDb();
    const sp = searchParams(req);
    const page = intParam(sp.get("page"), 1, 1, 10000);
    const pageSize = intParam(sp.get("pageSize"), 25, 1, 100);
    const result = await listAdminOrders(db, {
      status: sp.get("status") || undefined,
      q: sp.get("q")?.trim() || undefined,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    return ok({ ...result, page, pageSize });
  } catch (err) {
    return fail(err);
  }
}
