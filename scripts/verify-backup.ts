/**
 * Нөөцийн бүрэн бүтэн байдлыг шалгах: npm run backup:verify -- <backup-file.json.gz>
 * Файлын sha256-г хажууд байх .sha256 файлтай (эсвэл ганц файл бол зөвхөн manifest) тулгаж, gzip/JSON/manifest-ийг задлан шалгана.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { verifyLogicalBackup } from "../src/server/backup";

async function main() {
  const fileArg = process.argv[2];
  if (!fileArg) {
    console.error("Хэрэглээ: npm run backup:verify -- backups/<file>.json.gz");
    process.exit(2);
  }
  const filePath = path.resolve(process.cwd(), fileArg);
  let expected: string | undefined;
  try {
    const sidecar = await fs.readFile(`${filePath}.sha256`, "utf8");
    expected = sidecar.trim().split(/\s+/)[0];
  } catch {
    expected = undefined;
  }
  const result = await verifyLogicalBackup(filePath, expected);
  if (!result.ok) {
    console.error(`[verify-backup] FAILED: ${result.reason} (checksum ${result.actualChecksum})`);
    process.exit(1);
  }
  console.log(`[verify-backup] OK: ${filePath}`);
  console.log(`[verify-backup] checksum: ${result.actualChecksum}${expected ? " (sidecar matched)" : " (no sidecar; archive+manifest checked)"}`);
  console.log(`[verify-backup] created: ${result.manifest?.createdAt}, tables: ${result.manifest?.tables.length}, rows: ${result.manifest?.totalRows}`);
}

main().catch((err) => {
  console.error("[verify-backup] error:", err);
  process.exit(1);
});
