import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, searchParams } from "@/server/http";
import { listAdminComments } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requirePermission("comments.moderate");
    return ok({ items: await listAdminComments(await getDb(), searchParams(req).get("status") || undefined) });
  } catch (err) {
    return fail(err);
  }
}
