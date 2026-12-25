import crypto from "node:crypto";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { adminRevokeDevice } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string; deviceId: string }> }) {
  try {
    const auth = await requirePermission("devices.manage");
    const { id, deviceId } = await ctx.params;
    return ok(await adminRevokeDevice(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id, deviceId, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}
