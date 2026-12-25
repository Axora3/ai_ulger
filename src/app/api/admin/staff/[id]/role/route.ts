import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission, requireReauth } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { updateStaffRole } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({ role: z.enum(["SUPER_ADMIN", "ADMIN", "CONTENT_MANAGER", "PAYMENT_MANAGER", "SUPPORT_AGENT", "ANALYST"]) });

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("roles.manage");
    await requireReauth(auth);
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    return ok(await updateStaffRole(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id, body.role, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}
