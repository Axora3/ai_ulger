import { getDb } from "@/server/db";
import { currentAuth } from "@/server/auth";
import { getObject, statObject } from "@/server/storage";
import { AppError, messageForCode } from "@/server/errors";
import { fail } from "@/server/http";
import { hasPermission, isStaffRole } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/** Төлбөрийн баримтыг зөвхөн захиалгын эзэн эсвэл payments.read эрхтэй админ үзнэ. Never public. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await currentAuth();
    if (!auth) throw new AppError("UNAUTHENTICATED", 401);
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("NOT_FOUND", 404);
    const db = await getDb();
    const row = (await db.query<{ storage_key: string; mime: string; original_filename: string; user_id: string }>(
      `SELECT pr.storage_key, pr.mime, pr.original_filename, o.user_id FROM payment_receipts pr JOIN orders o ON o.id = pr.order_id WHERE pr.id = $1`,
      [id],
    )).rows[0];
    if (!row) throw new AppError("NOT_FOUND", 404);
    const isOwner = row.user_id === auth.user.id;
    const canReview = isStaffRole(auth.user.role_code) && hasPermission(auth.user.role_code, "payments.read");
    if (!isOwner && !canReview) throw new AppError("NOT_FOUND", 404);
    const stat = await statObject(row.storage_key);
    if (!stat) throw new AppError("NOT_FOUND", 404);
    const buf = await getObject(row.storage_key);
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": row.mime,
        "Content-Length": String(buf.length),
        "Cache-Control": "private, no-store",
        "Content-Disposition": `inline; filename="receipt-${id}.${row.mime === "image/png" ? "png" : row.mime === "image/webp" ? "webp" : "jpg"}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof AppError && err.status === 401) return new Response(messageForCode("UNAUTHENTICATED"), { status: 401 });
    return fail(err);
  }
}
