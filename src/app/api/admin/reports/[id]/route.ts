import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { resolveContentReport } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({ status: z.enum(["OPEN", "RESOLVED", "DISMISSED"]) });

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("comments.moderate");
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    return ok(await resolveContentReport(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id, body.status));
  } catch (err) {
    return fail(err);
  }
}
