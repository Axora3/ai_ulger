import ExcelJS from "exceljs";

export type ExportColumn = { key: string; header: string; width?: number };

/** CSV formula injection-оос хамгаална: = + - @ tab CR-ээр эхэлсэн утгыг текст болгоно. */
export function sanitizeCsvValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return s;
}

export function escapeCsvCell(value: unknown): string {
  const s = sanitizeCsvValue(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** UTF-8 BOM-той CSV (Excel дээр монгол кирилл зөв нээгдэнэ). */
export function buildCsv(columns: ExportColumn[], rows: Record<string, unknown>[]): string {
  const lines = [columns.map((c) => escapeCsvCell(c.header)).join(",")];
  for (const row of rows) {
    lines.push(columns.map((c) => escapeCsvCell(row[c.key])).join(","));
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

/** Бодит XLSX (ExcelJS). Томъёо биш, зөвхөн текст/тоон утга хийнэ. */
export async function buildXlsx(sheetName: string, columns: ExportColumn[], rows: Record<string, unknown>[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "AI Үлгэр";
  wb.created = new Date();
  const ws = wb.addWorksheet(sheetName.slice(0, 31) || "Sheet1", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 20 }));
  ws.getRow(1).font = { bold: true };
  for (const row of rows) {
    const data: Record<string, unknown> = {};
    for (const c of columns) {
      const v = row[c.key];
      if (typeof v === "number" || typeof v === "boolean" || v === null || v === undefined) data[c.key] = v ?? "";
      else data[c.key] = sanitizeCsvValue(v);
    }
    ws.addRow(data);
  }
  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr as ArrayBuffer);
}

export function exportFileName(prefix: string, ext: "csv" | "xlsx"): string {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "").slice(0, 12);
  return `${prefix}-${stamp}.${ext}`;
}
