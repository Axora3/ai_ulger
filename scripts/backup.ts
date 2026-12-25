/**
 * Логик нөөцлөлт: npm run backup
 * PGlite (local) эсвэл DATABASE_URL (Postgres) дээрх бүх public хүснэгтийг JSON+gzip болгож backups/ дотор бичнэ.
 * Анхаар: PGlite файлыг нэг процесс зэрэг эзэмших тул dev server ажиллаж байхад энэ скриптийг тусдаа процессоор
 * ажиллуулахын оронд админ API (POST /api/admin/backups) ашиглана. Postgres дээр скрипт бие даан ажиллана.
 */
import { getDb } from "../src/server/db";
import { createLogicalBackup, verifyLogicalBackup } from "../src/server/backup";

async function main() {
  const note = process.argv.slice(2).join(" ").trim() || null;
  const db = await getDb();
  try {
    const result = await createLogicalBackup(db, { createdBy: null, note });
    const verify = await verifyLogicalBackup(result.filePath, result.checksum);
    console.log(`[backup] file: ${result.filePath}`);
    console.log(`[backup] size: ${result.sizeBytes} bytes, checksum: ${result.checksum}`);
    console.log(`[backup] tables: ${result.manifest.tables.length}, rows: ${result.manifest.totalRows}`);
    console.log(`[backup] verify: ${verify.ok ? "OK" : "FAILED — " + verify.reason}`);
    if (!verify.ok) process.exitCode = 1;
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error("[backup] failed:", err);
  process.exit(1);
});
