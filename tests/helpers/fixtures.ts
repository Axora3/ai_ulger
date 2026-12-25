/**
 * Интеграцийн тестийн нийтлэг бэлтгэл: тусгаарлагдсан in-memory PGlite, түр storage/backup хавтас,
 * role/permission/plan/settings суурь өгөгдөл.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { __resetDbForTests, __setTestDb, type Db } from "@/server/db";
import { PERMISSIONS, ROLE_PERMISSIONS } from "@/lib/permissions";
import { BANK_SETTINGS_KEY, ROLE_LABELS, SITE_SETTINGS_KEY } from "@/lib/constants";
import { DEFAULT_BANK, DEFAULT_REWARDS, DEFAULT_SITE, setSetting } from "@/server/settings";
import { registerUser } from "@/server/services/auth-service";
import { hashPassword } from "@/server/crypto";

export const TMP_ROOT = path.join(process.cwd(), "tmp", "vitest");
export let TEST_STORAGE_DIR = "";
export let TEST_BACKUP_DIR = "";

export function testMeta(ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36") {
  return { ipHash: "test-ip-hash", userAgent: ua };
}

export function uniqueEmail(prefix = "user"): string {
  return `${prefix}-${crypto.randomBytes(4).toString("hex")}@test.local`;
}

export async function setupTestEnv(): Promise<Db> {
  const runDir = path.join(TMP_ROOT, `${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  TEST_STORAGE_DIR = path.join(runDir, "storage");
  TEST_BACKUP_DIR = path.join(runDir, "backups");
  fs.mkdirSync(TEST_STORAGE_DIR, { recursive: true });
  fs.mkdirSync(TEST_BACKUP_DIR, { recursive: true });
  process.env.APP_ENV = "test";
  process.env.STORAGE_DIR = TEST_STORAGE_DIR;
  process.env.BACKUP_DIR = TEST_BACKUP_DIR;
  process.env.PLAYBACK_SIGNING_SECRET = "test-signing-secret-0123456789abcdef0123456789abcdef";
  process.env.APP_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
  delete process.env.DATABASE_URL;

  const db = await __setTestDb();
  await seedBase(db);
  return db;
}

export async function teardownTestEnv(): Promise<void> {
  await __resetDbForTests();
  const storage = TEST_STORAGE_DIR;
  if (storage) {
    const runDir = path.dirname(storage);
    if (runDir.startsWith(TMP_ROOT)) await fsp.rm(runDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function seedBase(db: Db): Promise<void> {
  for (const role of ["SUPER_ADMIN", "ADMIN", "CONTENT_MANAGER", "PAYMENT_MANAGER", "SUPPORT_AGENT", "ANALYST", "USER"]) {
    await db.query("INSERT INTO roles(code, name, description, is_admin) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [
      role, ROLE_LABELS[role] ?? role, ROLE_LABELS[role] ?? role, role !== "USER",
    ]);
  }
  for (const [code, desc] of Object.entries(PERMISSIONS)) {
    await db.query("INSERT INTO permissions(code, description) VALUES ($1,$2) ON CONFLICT DO NOTHING", [code, desc]);
  }
  for (const [role, perms] of Object.entries(ROLE_PERMISSIONS)) {
    for (const p of perms) {
      await db.query("INSERT INTO role_permissions(role_code, permission_code) VALUES ($1,$2) ON CONFLICT DO NOTHING", [role, p]);
    }
  }
  await db.query("INSERT INTO genres(slug, name, description, sort_order) VALUES ('drama','Драм','Драм төрөл',1), ('sci-fi','Шинжлэх ухааны уран зөгнөл','SCI-FI',2) ON CONFLICT DO NOTHING");
  await setSetting(db, BANK_SETTINGS_KEY, DEFAULT_BANK, null);
  await setSetting(db, SITE_SETTINGS_KEY, DEFAULT_SITE, null);
  await setSetting(db, "rewards", DEFAULT_REWARDS, null);

  const ensurePlan = async (code: "SINGLE_MOVIE" | "PREMIUM", name: string, price: number, days: number, sort: number) => {
    const ins = await db.query<{ id: string }>(
      "INSERT INTO plans(code, name, description, is_active, is_visible, sort_order) VALUES ($1,$2,$3,true,true,$4) RETURNING id",
      [code, name, `${name} багц`, sort],
    );
    await db.query("INSERT INTO plan_prices(plan_id, price_mnt, duration_days, is_active) VALUES ($1,$2,$3,true)", [ins.rows[0].id, price, days]);
  };
  await ensurePlan("SINGLE_MOVIE", "Нэг кино", 3900, 30, 1);
  await ensurePlan("PREMIUM", "PREMIUM", 7900, 30, 2);
}

export async function enableBank(db: Db): Promise<void> {
  await setSetting(db, BANK_SETTINGS_KEY, {
    bank_name: "Тест банк",
    account_number: "1234567890",
    account_holder: "AI Үлгэр ХХК",
    instructions: "Гүйлгээний утган дээр захиалгын кодоо бичнэ үү.",
    contact_phone: "77001122",
    contact_email: "billing@test.local",
  }, null);
}

export const DEFAULT_PASSWORD = "TestPass2026!";

export async function createUser(
  db: Db,
  opts: { email?: string; password?: string; name?: string; role?: string } = {},
): Promise<{ id: string; email: string; password: string }> {
  const email = opts.email ?? uniqueEmail();
  const password = opts.password ?? DEFAULT_PASSWORD;
  const user = await registerUser(db, { name: opts.name ?? "Тест хэрэглэгч", email, password }, testMeta());
  if (opts.role && opts.role !== "USER") {
    await db.query("UPDATE profiles SET role_code = $1 WHERE id = $2", [opts.role, user.id]);
  }
  return { id: user.id, email, password };
}

export async function createAdmin(db: Db, role = "SUPER_ADMIN"): Promise<{ id: string; email: string; password: string; role: string }> {
  const u = await createUser(db, { role, name: "Тест админ" });
  return { ...u, role };
}

/** Нийтлэгдсэн кино (+ READY HLS asset, шаардвал HLS файлууд). */
export async function createMovie(
  db: Db,
  opts: {
    slug?: string; title?: string; accessType?: "FREE" | "PAID"; price?: number; type?: "MOVIE" | "SERIES";
    status?: "DRAFT" | "PUBLISHED" | "HIDDEN" | "ARCHIVED"; premiumIncluded?: boolean; isComingSoon?: boolean;
    withAsset?: boolean; withFiles?: boolean; createdBy?: string | null; genreSlug?: string | null;
  } = {},
): Promise<{ id: string; slug: string; assetId: string | null; storageKey: string | null }> {
  const slug = opts.slug ?? `test-movie-${crypto.randomBytes(4).toString("hex")}`;
  const status = opts.status ?? "PUBLISHED";
  const accessType = opts.accessType ?? "PAID";
  const type = opts.type ?? "MOVIE";
  const price = opts.price ?? (accessType === "PAID" ? 3900 : 0);
  const ins = await db.query<{ id: string }>(
    `INSERT INTO movies(slug, title, description, type, age_rating, status, access_type, price_mnt, premium_included, is_coming_soon, is_featured, created_by, published_at)
     VALUES ($1,$2,'Тест тайлбар',$9,'12+',$3,$4,$5,$6,$7,false,$8, now()) RETURNING id`,
    [slug, opts.title ?? `Тест кино ${slug}`, status, accessType, price, opts.premiumIncluded ?? true, opts.isComingSoon ?? false, opts.createdBy ?? null, type],
  );
  const id = ins.rows[0].id;
  if (opts.genreSlug) {
    await db.query("INSERT INTO movie_genres(movie_id, genre_id) SELECT $1, id FROM genres WHERE slug = $2 ON CONFLICT DO NOTHING", [id, opts.genreSlug]);
  }
  let assetId: string | null = null;
  let storageKey: string | null = null;
  if (opts.withAsset) {
    const a = await db.query<{ id: string }>(
      `INSERT INTO video_assets(movie_id, kind, storage_provider, storage_key, duration_seconds, status) VALUES ($1,'HLS','LOCAL','placeholder',12,'READY') RETURNING id`,
      [id],
    );
    assetId = a.rows[0].id;
    storageKey = `private/hls/${assetId}`;
    await db.query("UPDATE video_assets SET storage_key = $1, hls_master_key = $1 WHERE id = $2", [storageKey, assetId]);
    if (opts.withFiles) {
      const dir = path.join(TEST_STORAGE_DIR, "private", "hls", assetId);
      fs.mkdirSync(path.join(dir, "v360"), { recursive: true });
      fs.writeFileSync(path.join(dir, "master.m3u8"), "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000\nv360/index.m3u8\n");
      fs.writeFileSync(path.join(dir, "v360", "index.m3u8"), "#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXTINF:12.0,\nseg_000.ts\n#EXT-X-ENDLIST\n");
      fs.writeFileSync(path.join(dir, "v360", "seg_000.ts"), Buffer.from([0x47, 0x40, 0x00, 0x10, 0x00, 0x00, 0x00, 0x01]));
    }
  }
  return { id, slug, assetId, storageKey };
}

/** 1x1 PNG + давтагдахгүй сүүлчийн байт (receipt sha256 ялгаатай байхын тулд). */
export function pngReceipt(tag = "r"): Buffer {
  const base = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const extra = Buffer.from(`\n#${tag}-${crypto.randomBytes(6).toString("hex")}`, "ascii");
  return Buffer.concat([base, extra]);
}

export function expectAppError(fn: () => Promise<unknown>, code: string): Promise<any> {
  return fn().then(
    () => {
      throw new Error(`Хүлээсэн алдаа: ${code}, гэвч амжилттай боллоо`);
    },
    (err: { code?: string; message?: string }) => {
      if (err.code !== code) throw new Error(`Хүлээсэн алдаа ${code}, гарсан: ${err.code ?? err.message}`);
      return err;
    },
  );
}

export { hashPassword };
