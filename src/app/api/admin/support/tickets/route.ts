import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, searchParams } from "@/server/http";
import { listAdminTickets } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requirePermission("support.manage");
    return ok({ items: await listAdminTickets(await getDb(), searchParams(req).get("status") || undefined) });
  } catch (err) {
    return fail(err);
  }
}
