import crypto from "node:crypto";
import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { upsertEpisode } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  seasonNumber: z.number().int().min(1).max(100),
  episodeNumber: z.number().int().min(1).max(1000),
  title: z.string().min(1).max(200),
  description: z.string().max(3000).optional(),
  duration_seconds: z.number().int().min(0).max(200000).nullable().optional(),
  is_free: z.boolean().optional(),
  intro_start_seconds: z.number().int().min(0).nullable().optional(),
  intro_end_seconds: z.number().int().min(0).nullable().optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "HIDDEN"]).optional(),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission("episodes.write");
    const { id } = await ctx.params;
    const body = await readJson(req, schema);
    const db = await getDb();
    return ok(await upsertEpisode(db, { id: auth.user.id, role: auth.user.role_code }, id, body, undefined, req.headers.get("x-request-id") ?? crypto.randomUUID()), { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
