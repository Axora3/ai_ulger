import { z } from "zod";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { AppError } from "@/server/errors";

export const dynamic = "force-dynamic";

const schema = z.object({ message: z.string().trim().min(1).max(3000) });

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    const db = await getDb();
    const t = (await db.query("SELECT id, ticket_number, subject, category, status, priority, created_at, updated_at FROM support_tickets WHERE id = $1 AND user_id = $2", [id, auth.user.id])).rows[0];
    if (!t) throw new AppError("NOT_FOUND", 404);
    const msgs = (await db.query("SELECT id, sender_role, body, created_at FROM ticket_messages WHERE ticket_id = $1 ORDER BY created_at ASC", [id])).rows;
    return ok({ ticket: t, messages: msgs });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    enforceRateLimit(`support-msg:${auth.user.id}`, 20, 3600_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const t = (await db.query<{ status: string }>("SELECT status FROM support_tickets WHERE id = $1 AND user_id = $2", [id, auth.user.id])).rows[0];
    if (!t) throw new AppError("NOT_FOUND", 404);
    if (t.status === "CLOSED") throw new AppError("CONFLICT", 409, { reason: "ticket_closed" });
    await db.transaction(async (tx) => {
      await tx.query("INSERT INTO ticket_messages(ticket_id, sender_id, sender_role, body) VALUES ($1,$2,'USER',$3)", [id, auth.user.id, body.message]);
      await tx.query("UPDATE support_tickets SET status = CASE WHEN status IN ('RESOLVED','WAITING_FOR_USER') THEN 'IN_PROGRESS' ELSE status END, updated_at = now() WHERE id = $1", [id]);
    });
    return ok({ sent: true }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
