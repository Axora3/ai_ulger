import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { AppError } from "@/server/errors";
import { fail, searchParams } from "@/server/http";
import { buildCsv, buildXlsx, exportFileName, type ExportColumn } from "@/server/export";
import { writeAudit } from "@/server/audit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Dataset = { sheet: string; columns: ExportColumn[]; sql: string };

const DATASETS: Record<string, Dataset> = {
  orders: {
    sheet: "Orders",
    columns: [
      { key: "order_number", header: "Захиалгын дугаар", width: 22 }, { key: "user_email", header: "Хэрэглэгч", width: 28 },
      { key: "type", header: "Төрөл", width: 16 }, { key: "movie_title", header: "Кино", width: 24 }, { key: "status", header: "Төлөв", width: 18 },
      { key: "amount_mnt", header: "Дүн (₮)", width: 12 }, { key: "discount_mnt", header: "Хямдрал (₮)", width: 12 }, { key: "total_mnt", header: "Нийт (₮)", width: 12 },
      { key: "transaction_code", header: "Гүйлгээний код", width: 20 }, { key: "purpose", header: "Зорилго", width: 10 },
      { key: "created_at", header: "Үүсгэсэн", width: 22 }, { key: "approved_at", header: "Батлагдсан", width: 22 },
    ],
    sql: `SELECT o.order_number, p.email AS user_email, o.type, m.title AS movie_title, o.status, o.amount_mnt, o.discount_mnt, o.total_mnt, o.transaction_code, o.purpose, o.created_at, o.approved_at
          FROM orders o JOIN profiles p ON p.id = o.user_id LEFT JOIN movies m ON m.id = o.movie_id ORDER BY o.created_at DESC LIMIT 20000`,
  },
  users: {
    sheet: "Users",
    columns: [
      { key: "name", header: "Нэр", width: 24 }, { key: "email", header: "Имэйл", width: 30 }, { key: "phone", header: "Утас", width: 16 },
      { key: "role_code", header: "Эрх", width: 18 }, { key: "status", header: "Төлөв", width: 12 }, { key: "email_verified_at", header: "Имэйл баталгаажсан", width: 22 },
      { key: "last_login_at", header: "Сүүлд нэвтэрсэн", width: 22 }, { key: "created_at", header: "Бүртгүүлсэн", width: 22 },
    ],
    sql: `SELECT name, email, phone, role_code, status, email_verified_at, last_login_at, created_at FROM profiles ORDER BY created_at DESC LIMIT 20000`,
  },
  entitlements: {
    sheet: "Entitlements",
    columns: [
      { key: "user_email", header: "Хэрэглэгч", width: 28 }, { key: "type", header: "Төрөл", width: 12 }, { key: "movie_title", header: "Кино", width: 24 },
      { key: "order_number", header: "Захиалга", width: 22 }, { key: "starts_at", header: "Эхэлсэн", width: 22 }, { key: "expires_at", header: "Дуусах", width: 22 },
      { key: "revoked_at", header: "Цуцалсан", width: 22 }, { key: "revoke_reason", header: "Шалтгаан", width: 16 },
    ],
    sql: `SELECT p.email AS user_email, e.type, m.title AS movie_title, o.order_number, e.starts_at, e.expires_at, e.revoked_at, e.revoke_reason
          FROM entitlements e JOIN profiles p ON p.id = e.user_id LEFT JOIN movies m ON m.id = e.movie_id LEFT JOIN orders o ON o.id = e.order_id ORDER BY e.created_at DESC LIMIT 20000`,
  },
  refunds: {
    sheet: "Refunds",
    columns: [
      { key: "order_number", header: "Захиалга", width: 22 }, { key: "user_email", header: "Хэрэглэгч", width: 28 }, { key: "status", header: "Төлөв", width: 14 },
      { key: "reason", header: "Шалтгаан", width: 36 }, { key: "total_mnt", header: "Дүн (₮)", width: 12 }, { key: "requested_at", header: "Хүссэн", width: 22 },
      { key: "refunded_at", header: "Буцаасан", width: 22 },
    ],
    sql: `SELECT o.order_number, p.email AS user_email, r.status, r.reason, o.total_mnt, r.requested_at, r.refunded_at
          FROM refunds r JOIN orders o ON o.id = r.order_id JOIN profiles p ON p.id = r.user_id ORDER BY r.requested_at DESC LIMIT 20000`,
  },
  audit: {
    sheet: "Audit",
    columns: [
      { key: "created_at", header: "Огноо", width: 22 }, { key: "actor_email", header: "Гүйцэтгэгч", width: 28 }, { key: "actor_role", header: "Эрх", width: 16 },
      { key: "action", header: "Үйлдэл", width: 24 }, { key: "entity_type", header: "Объект", width: 16 }, { key: "summary", header: "Товч", width: 40 }, { key: "reason", header: "Шалтгаан", width: 28 },
    ],
    sql: `SELECT a.created_at, p.email AS actor_email, a.actor_role, a.action, a.entity_type, a.summary, a.reason FROM audit_logs a LEFT JOIN profiles p ON p.id = a.actor_id ORDER BY a.created_at DESC LIMIT 20000`,
  },
};

export async function GET(req: Request) {
  try {
    const auth = await requirePermission("reports.export");
    const sp = searchParams(req);
    const type = sp.get("type") ?? "orders";
    const format = sp.get("format") === "xlsx" ? "xlsx" : "csv";
    const ds = DATASETS[type];
    if (!ds) throw new AppError("VALIDATION_ERROR", 400, { field: "type", allowed: Object.keys(DATASETS) });
    const db = await getDb();
    const rows = (await db.query(ds.sql)).rows as Record<string, unknown>[];
    // BigInt/огнооны утгыг export-д тохируулна.
    const normalized = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v])));
    const fileName = exportFileName(`ai-ulger-${type}`, format);
    await writeAudit(db, { actorId: auth.user.id, actorRole: auth.user.role_code, action: "REPORT_EXPORTED", entityType: "export", entityId: type, summary: `Тайлан татав: ${type} (${format.toUpperCase()}, ${rows.length} мөр)` });
    if (format === "xlsx") {
      const buf = await buildXlsx(ds.sheet, ds.columns, normalized);
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const csv = buildCsv(ds.columns, normalized);
    return new Response(csv, {
      status: 200,
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (err) {
    return fail(err);
  }
}
