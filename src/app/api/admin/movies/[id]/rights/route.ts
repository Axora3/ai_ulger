import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { upsertRights } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  rights_owner: z.string().min(2).max(200),
  license_status: z.enum(["OWNED_ORIGINAL", "LICENSED", "TEST_ONLY", "UNVERIFIED"]),
  source: z.string().min(1).max(500),
  commercial_use_permitted: z.boolean(),
  territory: z.string().min(2).max(200),
  license_expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  evidence_ref: z.string().max(500).nullable().optional(),
  ai_generated_disclosure: z.string().min(2).max(1000),
  approve: z.boolean(),
});

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("movies.write");
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    const db = await getDb();
    return ok(await upsertRights(db, { id: auth.user.id, role: auth.user.role_code }, id, body, req.headers.get("x-request-id") ?? crypto.randomUUID()));
  } catch (err) {
    return fail(err);
  }
}
