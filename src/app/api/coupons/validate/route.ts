import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { getActivePlan, previewCoupon } from "@/server/services/payments-service";
import { AppError } from "@/server/errors";

const schema = z.object({
  code: z.string().min(1).max(40),
  type: z.enum(["SINGLE_MOVIE", "PREMIUM"]),
  movieId: z.string().uuid().optional().nullable(),
});

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    const body = await readJson(req, schema);
    const db = await getDb();
    let amountMnt: number;
    if (body.type === "SINGLE_MOVIE") {
      if (!body.movieId) throw new AppError("VALIDATION_ERROR", 400, { field: "movieId" });
      const mv = await db.query<{ price_mnt: number; status: string; is_coming_soon: boolean; access_type: string }>("SELECT price_mnt, status, is_coming_soon, access_type FROM movies WHERE id = $1 AND deleted_at IS NULL", [body.movieId]);
      const m = mv.rows[0];
      if (!m || m.status !== "PUBLISHED" || m.is_coming_soon || m.access_type !== "PAID") throw new AppError("CONTENT_NOT_AVAILABLE", 400);
      amountMnt = m.price_mnt;
    } else {
      const plan = await getActivePlan(db, "PREMIUM");
      if (!plan) throw new AppError("PLAN_NOT_AVAILABLE", 400);
      amountMnt = plan.price_mnt;
    }
    const result = await previewCoupon(db, { code: body.code, userId: auth.user.id, amountMnt, orderType: body.type });
    return ok({ ...result, amountMnt });
  } catch (err) {
    return fail(err);
  }
}
