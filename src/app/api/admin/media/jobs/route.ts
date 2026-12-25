import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { listMediaJobs } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requirePermission("media.process");
    return ok({ items: await listMediaJobs(await getDb()) });
  } catch (err) {
    return fail(err);
  }
}
