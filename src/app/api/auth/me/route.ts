import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { currentAuth } from "@/server/auth";
import { toPublicUser } from "@/server/services/auth-service";
import { getAccessSummary } from "@/server/services/entitlements-service";
import { permissionsForRole, isStaffRole } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await currentAuth();
    if (!auth) return ok({ user: null });
    const db = await getDb();
    const summary = await getAccessSummary(db, auth.user.id);
    return ok({
      user: toPublicUser(auth.user),
      access: summary,
      isStaff: isStaffRole(auth.user.role_code),
      permissions: permissionsForRole(auth.user.role_code),
      deviceId: auth.deviceId,
    });
  } catch (err) {
    return fail(err);
  }
}
