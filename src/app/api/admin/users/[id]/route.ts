import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission, requireReauth } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { getAdminUser, updateAdminUser } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  status: z.enum(["ACTIVE", "BLOCKED"]).optional(),
  role: z.enum(["SUPER_ADMIN", "ADMIN", "CONTENT_MANAGER", "PAYMENT_MANAGER", "SUPPORT_AGENT", "ANALYST", "USER"]).optional(),
  name: z.string().min(2).max(80).optional(),
});

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission("users.read");
    const { id } = await ctx.params;
    return ok(await getAdminUser(await getDb(), id));
  } catch (err) {
    return fail(err);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    let auth;
    if (body.role) {
      auth = await requirePermission("roles.manage");
      await requireReauth(auth);
    } else {
      auth = await requirePermission("users.write");
    }
    const db = await getDb();
    return ok(await updateAdminUser(db, { id: auth.user.id, role: auth.user.role_code }, id, body, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}
