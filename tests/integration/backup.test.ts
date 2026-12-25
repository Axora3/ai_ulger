import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import zlib from "node:zlib";
import { promisify } from "node:util";
import type { Db } from "@/server/db";
import { setupTestEnv, teardownTestEnv, createUser, createAdmin, createMovie } from "../helpers/fixtures";
import { createLogicalBackup, listBackups, verifyBackupById, verifyLogicalBackup } from "@/server/backup";

let db: Db;
let adminId: string;

beforeAll(async () => {
  db = await setupTestEnv();
  const a = await createAdmin(db, "SUPER_ADMIN");
  adminId = a.id;
  await createUser(db, { name: "Нөөцийн тест хэрэглэгч" });
  await createMovie(db, { title: "Нөөцийн тест кино" });
});

afterAll(async () => {
  await teardownTestEnv();
});

describe("Логик нөөцлөлт ба бүрэн бүтэн байдлын шалгалт", () => {
  it("нөөц үүсгэж, checksum/manifest-аар баталгаажуулж, backup_records-д бүртгэнэ", async () => {
    const before = await listBackups(db);
    const b = await createLogicalBackup(db, { createdBy: adminId, note: "интеграцийн тест" });
    expect(b.fileName).toMatch(/^ulger-backup-\d{8}-\d{6}-[a-z0-9]+\.json\.gz$/);
    expect(b.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(b.manifest.format).toBe("ulger-logical-backup-v1");
    const names = b.manifest.tables.map((t) => t.name);
    expect(names).toContain("profiles");
    expect(names).toContain("movies");
    expect(names).not.toContain("backup_records");
    expect(names).not.toContain("schema_migrations");
    const profiles = b.manifest.tables.find((t) => t.name === "profiles");
    expect(profiles!.rows).toBeGreaterThanOrEqual(2);

    // sha256 sidecar файл зөв эсэх
    const sidecar = (await fs.readFile(`${b.filePath}.sha256`, "utf8")).trim();
    expect(sidecar).toBe(`${b.checksum}  ${b.fileName}`);

    const v = await verifyLogicalBackup(b.filePath, b.checksum);
    expect(v.ok).toBe(true);
    expect(v.actualChecksum).toBe(b.checksum);
    expect(v.manifest?.totalRows).toBe(b.manifest.totalRows);

    const byId = await verifyBackupById(db, b.id);
    expect(byId.ok).toBe(true);
    const after = await listBackups(db);
    expect(after.length).toBe(before.length + 1);
    const rec = after.find((r) => r.id === b.id);
    expect(rec?.verified_at).toBeTruthy();
    expect(rec?.created_by_name).toBeTruthy();
  });

  it("checksum таарахгүй, агуулга өөрчлөгдсөн, гэмтсэн архив, буруу manifest-ыг илрүүлнэ", async () => {
    const b = await createLogicalBackup(db, { createdBy: null, note: "tamper" });

    // 1) Checksum таарахгүй (файлын 1 байт өөрчилсөн)
    const original = await fs.readFile(b.filePath);
    const tampered = Buffer.from(original);
    tampered[tampered.length - 1] ^= 0xff;
    await fs.writeFile(b.filePath, tampered);
    const mismatch = await verifyLogicalBackup(b.filePath, b.checksum);
    expect(mismatch.ok).toBe(false);
    expect(mismatch.reason).toBe("checksum_mismatch");
    expect((await verifyBackupById(db, b.id)).ok).toBe(false);

    // 2) Гэмтсэн архив (checksum-гүйгээр шалгахад gzip/JSON уншиж чадахгүй)
    const corrupt = Buffer.from("not a gzip archive at all");
    await fs.writeFile(b.filePath, corrupt);
    const corruptRes = await verifyLogicalBackup(b.filePath);
    expect(corruptRes.ok).toBe(false);
    expect(corruptRes.reason).toBe("corrupt_archive");

    // 3) Буруу manifest
    const gzip = promisify(zlib.gzip);
    await fs.writeFile(b.filePath, await gzip(Buffer.from(JSON.stringify({ hello: "world" }))));
    const badManifest = await verifyLogicalBackup(b.filePath);
    expect(badManifest.ok).toBe(false);
    expect(badManifest.reason).toBe("invalid_manifest");

    // 4) Manifest дэх мөрийн тоо өгөгдөлтэй зөрчилдөхөд table_mismatch
    await fs.writeFile(
      b.filePath,
      await gzip(Buffer.from(JSON.stringify({
        manifest: { format: "ulger-logical-backup-v1", createdAt: new Date().toISOString(), tables: [{ name: "profiles", rows: 999 }], totalRows: 999 },
        data: { profiles: [] },
      }))),
    );
    const tableMismatch = await verifyLogicalBackup(b.filePath);
    expect(tableMismatch.ok).toBe(false);
    expect(tableMismatch.reason).toBe("table_mismatch:profiles");

    // 5) Байхгүй backup id
    expect((await verifyBackupById(db, "00000000-0000-0000-0000-000000000000")).reason).toBe("not_found");
  });
});
