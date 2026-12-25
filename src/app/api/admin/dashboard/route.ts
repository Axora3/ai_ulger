import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { getDashboardStats, getAnalytics } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requirePermission("dashboard.view");
    const db = await getDb();
    const days = Number(new URL(req.url).searchParams.get("days") ?? 30);
    const [stats, analytics] = await Promise.all([getDashboardStats(db), getAnalytics(db, Number.isFinite(days) ? days : 30)]);
    return ok({ stats, analytics });
  } catch (err) {
    return fail(err);
  }
}
