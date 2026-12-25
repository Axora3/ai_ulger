import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import type { Db } from "./db";
import { backupDir } from "./env";
import { sha256Hex } from "./crypto";

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const EXCLUDED_TABLES = new Set(["backup_records", "schema_migrations"]);

export type BackupManifest = {
  format: "ulger-logical-backup-v1";
  createdAt: string;
  tables: { name: string; rows: number }[];
  totalRows: number;
};

/**
 * Логик (JSON+gzip) нөөцлөлт. PGlite-ийн файлыг ажиллаж байгаа үед шууд хуулах нь аюултай тул
 * бүх public хүснэгтийг тогтвортой snapshot хэлбэрээр JSON болгон gzip-ээр бичиж, sha256 checksum үүсгэнэ.
 * Анхаар: backup файл нь хэрэглэгчийн мэдээлэл, password/totp hash агуулна — зөвхөн private агуулахад хадгална.
 */
export async function createLogicalBackup(db: Db, input: { createdBy: string | null; note?: string | null }): Promise<{ id: string; fileName: string; filePath: string; sizeBytes: number; checksum: string; manifest: BackupManifest }> {
  const now = new Date();
  const dir = backupDir();
  await fs.mkdir(dir, { recursive: true });
  const tablesRes = await db.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
  );
  const data: Record<string, unknown[]> = {};
  const manifestTables: BackupManifest["tables"] = [];
  let totalRows = 0;
  for (const { table_name } of tablesRes.rows) {
    if (EXCLUDED_TABLES.has(table_name) || !/^[a-z_][a-z0-9_]*$/.test(table_name)) continue;
    const res = await db.query(`SELECT * FROM "${table_name}"`);
    data[table_name] = res.rows;
    manifestTables.push({ name: table_name, rows: res.rows.length });
    totalRows += res.rows.length;
  }
  const manifest: BackupManifest = { format: "ulger-logical-backup-v1", createdAt: now.toISOString(), tables: manifestTables, totalRows };
  const payload = Buffer.from(JSON.stringify({ manifest, data }), "utf8");
  const gz = await gzip(payload, { level: 9 });
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
  const fileName = `ulger-backup-${stamp}-${Math.random().toString(36).slice(2, 8)}.json.gz`;
  const filePath = path.join(dir, fileName);
  await fs.writeFile(filePath, gz);
  await fs.writeFile(`${filePath}.sha256`, `${sha256Hex(gz)}  ${fileName}\n`, "utf8");
  const checksum = sha256Hex(gz);
  const ins = await db.query<{ id: string }>(
    "INSERT INTO backup_records(file_name, size_bytes, checksum, created_by, note) VALUES ($1,$2,$3,$4,$5) RETURNING id",
    [fileName, gz.byteLength, checksum, input.createdBy, (input.note ?? "").slice(0, 300) || null],
  );
  return { id: ins.rows[0].id, fileName, filePath, sizeBytes: gz.byteLength, checksum, manifest };
}

export async function verifyLogicalBackup(filePath: string, expectedChecksum?: string): Promise<{ ok: boolean; reason?: string; manifest?: BackupManifest; actualChecksum: string }> {
  const gz = await fs.readFile(filePath);
  const actualChecksum = sha256Hex(gz);
  if (expectedChecksum && expectedChecksum !== actualChecksum) {
    return { ok: false, reason: "checksum_mismatch", actualChecksum };
  }
  let parsed: { manifest?: BackupManifest; data?: Record<string, unknown[]> };
  try {
    const raw = await gunzip(gz);
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    return { ok: false, reason: "corrupt_archive", actualChecksum };
  }
  if (!parsed.manifest || parsed.manifest.format !== "ulger-logical-backup-v1" || !parsed.data) {
    return { ok: false, reason: "invalid_manifest", actualChecksum };
  }
  for (const t of parsed.manifest.tables) {
    if (!Array.isArray(parsed.data[t.name]) || parsed.data[t.name].length !== t.rows) {
      return { ok: false, reason: `table_mismatch:${t.name}`, actualChecksum };
    }
  }
  return { ok: true, manifest: parsed.manifest, actualChecksum };
}

export async function verifyBackupById(db: Db, id: string): Promise<{ ok: boolean; reason?: string }> {
  const res = await db.query<{ file_name: string; checksum: string }>("SELECT file_name, checksum FROM backup_records WHERE id = $1", [id]);
  const rec = res.rows[0];
  if (!rec) return { ok: false, reason: "not_found" };
  const filePath = path.join(backupDir(), path.basename(rec.file_name));
  const result = await verifyLogicalBackup(filePath, rec.checksum);
  if (result.ok) await db.query("UPDATE backup_records SET verified_at = now() WHERE id = $1", [id]);
  return { ok: result.ok, reason: result.reason };
}

export async function listBackups(db: Db): Promise<{ id: string; file_name: string; size_bytes: string | number; checksum: string; note: string | null; verified_at: string | null; created_at: string; created_by_name: string | null }[]> {
  const res = await db.query<{ id: string; file_name: string; size_bytes: string | number; checksum: string; note: string | null; verified_at: string | null; created_at: string; created_by_name: string | null }>(
    `SELECT b.id, b.file_name, b.size_bytes, b.checksum, b.note, b.verified_at, b.created_at, p.name AS created_by_name
     FROM backup_records b LEFT JOIN profiles p ON p.id = b.created_by ORDER BY b.created_at DESC LIMIT 100`,
  );
  return res.rows;
}
