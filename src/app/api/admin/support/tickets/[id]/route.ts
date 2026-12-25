import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { getAdminTicket, replyToTicket } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  body: z.string().min(1).max(4000),
  status: z.enum(["OPEN", "IN_PROGRESS", "WAITING_FOR_USER", "RESOLVED", "CLOSED"]).optional(),
});

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requirePermission("support.manage");
    const { id } = await ctx.params;
    return ok(await getAdminTicket(await getDb(), id));
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("support.manage");
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    return ok(await replyToTicket(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id, body));
  } catch (err) {
    return fail(err);
  }
}
