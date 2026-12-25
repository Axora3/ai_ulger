import fs from "node:fs/promises";
import path from "node:path";
import { storageRoot } from "./env";
import { AppError } from "./errors";

const ALLOWED_PREFIXES = ["public/", "private/", "tmp/"];

export function isR2Mode(): boolean {
  return (process.env.STORAGE_PROVIDER ?? "local").toLowerCase() === "r2";
}

/** Path traversal-оос хамгаалсан object path. */
export function resolveObjectPath(key: string): string {
  if (isR2Mode()) {
    throw new AppError("NOT_CONFIGURED", 503, { reason: "R2 storage adapter not implemented in this build; use STORAGE_PROVIDER=local" });
  }
  if (!key || key.includes("\0") || key.includes("\\") || key.startsWith("/") || /^[a-zA-Z]:/.test(key)) {
    throw new AppError("VALIDATION_ERROR", 400, { reason: "invalid object key" });
  }
  const parts = key.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new AppError("VALIDATION_ERROR", 400, { reason: "invalid object key" });
  }
  if (!ALLOWED_PREFIXES.some((p) => key.startsWith(p))) {
    throw new AppError("VALIDATION_ERROR", 400, { reason: "object namespace not allowed" });
  }
  const root = path.resolve(storageRoot());
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) {
    throw new AppError("VALIDATION_ERROR", 400, { reason: "path traversal blocked" });
  }
  return full;
}

export async function putObject(key: string, data: Buffer | Uint8Array | string): Promise<void> {
  const full = resolveObjectPath(key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, data);
}

export async function getObject(key: string): Promise<Buffer> {
  const full = resolveObjectPath(key);
  try {
    return await fs.readFile(full);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new AppError("NOT_FOUND", 404);
    throw err;
  }
}

export async function objectExists(key: string): Promise<boolean> {
  try {
    await fs.access(resolveObjectPath(key));
    return true;
  } catch {
    return false;
  }
}

export async function statObject(key: string): Promise<{ size: number; isFile: boolean } | null> {
  try {
    const s = await fs.stat(resolveObjectPath(key));
    return { size: s.size, isFile: s.isFile() };
  } catch {
    return null;
  }
}

export async function deleteObject(key: string): Promise<void> {
  const full = resolveObjectPath(key);
  await fs.rm(full, { force: true });
}

export async function deletePrefix(prefix: string): Promise<void> {
  const full = resolveObjectPath(prefix.replace(/\/+$/, "") + "/x");
  const dir = path.dirname(full);
  await fs.rm(dir, { recursive: true, force: true });
}

export async function listObjects(prefix: string): Promise<{ key: string; size: number }[]> {
  const root = path.resolve(storageRoot());
  const probe = resolveObjectPath(prefix.replace(/\/+$/, "") + "/x");
  const dir = path.dirname(probe);
  const out: { key: string; size: number }[] = [];
  async function walk(current: string, rel: string) {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path.join(current, e.name), childRel);
      else {
        const st = await fs.stat(path.join(current, e.name));
        out.push({ key: childRel, size: st.size });
      }
    }
  }
  await walk(dir, path.relative(root, dir).split(path.sep).join("/"));
  return out;
}

/** Storage usage (bytes) by top-level namespace. */
export async function storageUsage(): Promise<{ totalBytes: number; byPrefix: Record<string, number> }> {
  const byPrefix: Record<string, number> = {};
  let totalBytes = 0;
  for (const prefix of ["public/", "private/", "tmp/"]) {
    const items = await listObjects(prefix);
    const sum = items.reduce((a, b) => a + b.size, 0);
    byPrefix[prefix.replace("/", "")] = sum;
    totalBytes += sum;
  }
  return { totalBytes, byPrefix };
}

export function detectImageMime(buf: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return "image/png";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

const MIME_BY_EXT: Record<string, string> = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".m4s": "video/iso.segment",
  ".mp4": "video/mp4",
  ".vtt": "text/vtt; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

/** Нийтийн зар сурталчилгаа/зураг Next.js-ийн public/uploads дотор хадгална (зөвхөн админ upload). */
export async function putWebImage(folder: "posters" | "backdrops" | "banners" | "misc", data: Buffer, mime: "image/jpeg" | "image/png" | "image/webp"): Promise<{ url: string; key: string }> {
  const ext = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
  const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  const dir = path.join(process.cwd(), "public", "uploads", folder);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name), data);
  return { url: `/uploads/${folder}/${name}`, key: `uploads/${folder}/${name}` };
}

export function contentTypeForKey(key: string): string {
  return MIME_BY_EXT[path.extname(key).toLowerCase()] ?? "application/octet-stream";
}
