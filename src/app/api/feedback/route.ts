import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { currentAuth } from "@/server/auth";

const schema = z.object({ rating: z.number().int().min(1).max(5).optional().nullable(), message: z.string().trim().min(3).max(2000) });

export async function POST(req: Request) {
  try {
    const auth = await currentAuth();
    const body = await readJson(req, schema);
    enforceRateLimit(`feedback:${auth?.user.id ?? "guest"}`, 5, 24 * 3600_000);
    const db = await getDb();
    await db.query("INSERT INTO feedback(user_id, rating, message) VALUES ($1,$2,$3)", [auth?.user.id ?? null, body.rating ?? null, body.message]);
    return ok({ received: true }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
