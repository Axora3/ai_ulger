import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";

export const dynamic = "force-dynamic";

const schema = z.object({
  new_movies: z.boolean().optional(),
  expiring_soon: z.boolean().optional(),
  payment_updates: z.boolean().optional(),
  marketing: z.boolean().optional(),
});

export async function GET() {
  try {
    const auth = await requireUser();
    const db = await getDb();
    await db.query("INSERT INTO notification_preferences(user_id) VALUES ($1) ON CONFLICT DO NOTHING", [auth.user.id]);
    const pref = (await db.query("SELECT new_movies, expiring_soon, payment_updates, marketing FROM notification_preferences WHERE user_id = $1", [auth.user.id])).rows[0];
    return ok({ preferences: pref });
  } catch (err) {
    return fail(err);
  }
}

export async function PUT(req: Request) {
  try {
    const auth = await requireUser();
    const body = await readJson(req, schema);
    const db = await getDb();
    const cur = (await db.query("SELECT new_movies, expiring_soon, payment_updates, marketing FROM notification_preferences WHERE user_id = $1", [auth.user.id])).rows[0] ?? {};
    const next = { new_movies: true, expiring_soon: true, payment_updates: true, marketing: false, ...cur, ...body };
    await db.query(
      `INSERT INTO notification_preferences(user_id, new_movies, expiring_soon, payment_updates, marketing) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id) DO UPDATE SET new_movies = EXCLUDED.new_movies, expiring_soon = EXCLUDED.expiring_soon,
         payment_updates = EXCLUDED.payment_updates, marketing = EXCLUDED.marketing`,
      [auth.user.id, next.new_movies, next.expiring_soon, next.payment_updates, next.marketing],
    );
    return ok({ preferences: next });
  } catch (err) {
    return fail(err);
  }
}
