import { getDb } from "@/server/db";
import { clientMeta, enforceRateLimit, fail, ok } from "@/server/http";
import { requireUser } from "@/server/auth";
import { submitPayment } from "@/server/services/payments-service";
import { AppError } from "@/server/errors";
import { RUNTIME } from "@/lib/constants";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("ORDER_NOT_FOUND", 404);
    enforceRateLimit(`submit-payment:${auth.user.id}`, 20, 15 * 60_000);
    const meta = clientMeta(req);
    const contentType = req.headers.get("content-type") ?? "";
    if (!contentType.includes("multipart/form-data")) throw new AppError("RECEIPT_REQUIRED", 400);
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      throw new AppError("VALIDATION_ERROR", 400, { reason: "invalid multipart body" });
    }
    const file = form.get("receipt");
    if (!file || typeof file === "string") throw new AppError("RECEIPT_REQUIRED", 400);
    if (file.size > RUNTIME.MAX_RECEIPT_BYTES) throw new AppError("RECEIPT_INVALID", 400, { reason: "too large" });
    const buffer = Buffer.from(await file.arrayBuffer());
    const db = await getDb();
    const result = await submitPayment(db, auth.user.id, id, {
      bankTransactionRef: String(form.get("bankTransactionRef") ?? ""),
      senderName: String(form.get("senderName") ?? ""),
      note: form.get("note") ? String(form.get("note")) : null,
      receipt: { buffer, filename: (file as File).name || "receipt" },
      meta: { ipHash: meta.ipHash, userAgent: meta.userAgent },
    });
    return ok(result, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
