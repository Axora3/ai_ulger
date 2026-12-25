import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";

const reportSchema = z.object({ reason: z.string().trim().min(2).max(300) });

/** Сэтгэгдлийг устгах (эзэн нь) эсвэл report хийх (PATCH). */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    const db = await getDb();
    const res = await db.query("UPDATE comments SET status = 'DELETED', updated_at = now() WHERE id = $1 AND user_id = $2 AND status <> 'DELETED' RETURNING id", [id, auth.user.id]);
    return ok({ deleted: res.rows.length > 0 });
  } catch (err) {
    return fail(err);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    enforceRateLimit(`comment-report:${auth.user.id}`, 20, 60 * 60_000);
    const body = await readJson(req, reportSchema);
    const db = await getDb();
    const c = await db.query("SELECT 1 FROM comments WHERE id = $1 AND status = 'VISIBLE'", [id]);
    if (c.rows.length === 0) return ok({ reported: false });
    await db.query("INSERT INTO comment_reports(comment_id, user_id, reason) VALUES ($1,$2,$3)", [id, auth.user.id, body.reason]);
    return ok({ reported: true }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
