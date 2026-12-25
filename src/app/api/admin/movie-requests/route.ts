import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { AppError } from "@/server/errors";
import { fail, ok, readJson } from "@/server/http";
import { listMovieRequests, updateMovieRequest } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({ status: z.enum(["NEW", "PLANNED", "ADDED", "DECLINED"]), admin_note: z.string().max(500).nullable().optional() });

export async function GET() {
  try {
    await requirePermission("support.manage");
    return ok({ items: await listMovieRequests(await getDb()) });
  } catch (err) {
    return fail(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const auth = await requirePermission("support.manage");
    const sp = new URL(req.url).searchParams;
    const id = sp.get("id");
    if (!id) throw new AppError("VALIDATION_ERROR", 400, { field: "id" });
    const body = await readJson(req, schema);
    return ok(await updateMovieRequest(await getDb(), { id: auth.user.id, role: auth.user.role_code }, id, body));
  } catch (err) {
    return fail(err);
  }
}
