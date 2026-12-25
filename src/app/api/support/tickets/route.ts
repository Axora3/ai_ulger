import { z } from "zod";
import crypto from "node:crypto";
import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { createNotification } from "@/server/notifications";

export const dynamic = "force-dynamic";

const schema = z.object({
  subject: z.string().trim().min(3).max(150),
  category: z.enum(["GENERAL", "PAYMENT", "PLAYBACK", "ACCOUNT", "TECHNICAL", "REFUND"]).default("GENERAL"),
  message: z.string().trim().min(5).max(3000),
  priority: z.enum(["LOW", "NORMAL", "HIGH"]).default("NORMAL"),
});

export async function GET() {
  try {
    const auth = await requireUser();
    const db = await getDb();
    const rows = await db.query(
      `SELECT t.id, t.ticket_number, t.subject, t.category, t.status, t.priority, t.created_at, t.updated_at,
              (SELECT count(*)::int FROM ticket_messages tm WHERE tm.ticket_id = t.id) AS message_count
       FROM support_tickets t WHERE t.user_id = $1 ORDER BY t.updated_at DESC LIMIT 50`,
      [auth.user.id],
    );
    return ok({ tickets: rows.rows });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    enforceRateLimit(`support-create:${auth.user.id}`, 5, 3600_000);
    const body = await readJson(req, schema);
    const db = await getDb();
    const number = `TKT-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomInt(1000, 9999)}`;
    const ticket = await db.transaction(async (tx) => {
      const ins = await tx.query<{ id: string }>(
        "INSERT INTO support_tickets(ticket_number, user_id, subject, category, priority) VALUES ($1,$2,$3,$4,$5) RETURNING id",
        [number, auth.user.id, body.subject, body.category, body.priority],
      );
      await tx.query("INSERT INTO ticket_messages(ticket_id, sender_id, sender_role, body) VALUES ($1,$2,'USER',$3)", [ins.rows[0].id, auth.user.id, body.message]);
      await createNotification(tx, auth.user.id, { type: "SUPPORT", title: "Хүсэлт хүлээн авлаа", body: `${number} дугаартай хүсэлт дэмжлэгийн багт илгээгдлээ.`, link: `/account/support/${ins.rows[0].id}` });
      return ins.rows[0];
    });
    return ok({ ticketId: ticket.id, ticketNumber: number }, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
