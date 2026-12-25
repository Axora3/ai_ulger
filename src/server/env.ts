import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export type AppEnv = "development" | "test" | "staging" | "production";

export function getAppEnv(): AppEnv {
  const v = (process.env.APP_ENV ?? (process.env.NODE_ENV === "production" ? "production" : "development")).toLowerCase();
  if (v === "production" || v === "staging" || v === "test") return v;
  return "development";
}

export function isProduction(): boolean {
  return getAppEnv() === "production";
}

export function isTest(): boolean {
  return getAppEnv() === "test" || process.env.VITEST === "true";
}

export function appUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

export function projectRoot(): string {
  return process.cwd();
}

export function localDataDir(): string {
  const dir = process.env.LOCAL_DATA_DIR ?? "./data";
  return path.isAbsolute(dir) ? dir : path.join(projectRoot(), dir);
}

export function storageRoot(): string {
  const dir = process.env.STORAGE_DIR ?? path.join(localDataDir(), "storage");
  return path.isAbsolute(dir) ? dir : path.join(projectRoot(), dir);
}

export function backupDir(): string {
  const dir = process.env.BACKUP_DIR ?? path.join(projectRoot(), "backups");
  return path.isAbsolute(dir) ? dir : path.join(projectRoot(), dir);
}

/**
 * Playback/URL signing secret.
 * Production/staging: PLAYBACK_SIGNING_SECRET ЗААВАЛ байх ёстой (байхгүй бол алдаа шиднэ).
 * Local dev/test: тохируулаагүй бол data/dev-secret файлд random secret үүсгэж хадгална.
 */
export function signingSecret(): string {
  const envSecret = process.env.PLAYBACK_SIGNING_SECRET;
  if (envSecret && envSecret.length >= 32) return envSecret;
  if (getAppEnv() === "production" || getAppEnv() === "staging") {
    throw new Error("PLAYBACK_SIGNING_SECRET is required (min 32 chars) in production/staging");
  }
  if (envSecret && envSecret.length > 0) return envSecret;
  const file = path.join(localDataDir(), "dev-secret");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, crypto.randomBytes(48).toString("hex"), { mode: 0o600 });
  }
  return fs.readFileSync(file, "utf8").trim();
}

export function encryptionKey(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY;
  if (raw) {
    const buf = Buffer.from(raw, "base64");
    if (buf.length === 32) return buf;
    return crypto.createHash("sha256").update(raw).digest();
  }
  if (isProduction()) throw new Error("APP_ENCRYPTION_KEY is required in production");
  return Buffer.from(crypto.hkdfSync("sha256", Buffer.from(signingSecret()), Buffer.alloc(0), "ulger-encryption-v1", 32));
}

export function emailConfigured(): boolean {
  return Boolean(process.env.EMAIL_PROVIDER && process.env.EMAIL_PROVIDER !== "none" && process.env.EMAIL_API_KEY && process.env.EMAIL_FROM);
}

export function smsConfigured(): boolean {
  return Boolean(process.env.SMS_PROVIDER && process.env.SMS_PROVIDER !== "none" && process.env.SMS_API_KEY);
}

export function r2Configured(): boolean {
  return Boolean(
    process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET_NAME,
  );
}
