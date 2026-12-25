import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { currentAuth } from "@/server/auth";

const schema = z.object({ title: z.string().trim().min(2).max(150), description: z.string().trim().max(1000).optional().nullable() });

export async function POST(req: Request) {
  try {
    const auth = await currentAuth();
    const body = await readJson(req, schema);
    enforceRateLimit(`movie-request:${auth?.user.id ?? "guest"}`, 5, 24 * 3600_000);
    const db = await getDb();
    const ins = await db.query<{ id: string }>("INSERT INTO movie_requests(user_id, title, description) VALUES ($1,$2,$3) RETURNING id", [auth?.user.id ?? null, body.title, body.description?.trim() || null]);
    return ok({ id: ins.rows[0].id, status: "NEW" }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
