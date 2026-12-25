import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { listBackups } from "@/server/backup";
import { getSystemStatus } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requirePermission("system.view");
    const db = await getDb();
    const [status, backups] = await Promise.all([getSystemStatus(db), listBackups(db)]);
    return ok({ status, backups });
  } catch (err) {
    return fail(err);
  }
}
