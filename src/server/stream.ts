import { getDb } from "./db";
import { resolveObjectPath, contentTypeForKey } from "./storage";
import { validateStreamToken, resolvePlaybackAsset } from "./services/playback-service";
import fs from "node:fs/promises";

/**
 * HLS stream-ийн зөвшөөрөгдөх харьцангуй зам. Namespace-ээс гадуурх зам, traversal,
 * жагсаалтад байхгүй файлыг бүгдийг INVALID_PATH гэж үзнэ.
 * Зөвшөөрөгдөх хэлбэр:
 *   master.m3u8
 *   v360|v480|v720|v1080/index.m3u8
 *   v360|v480|v720|v1080/seg_000.ts ... (3 оронтой)
 *   subs/<lang>.vtt
 */
const VARIANT_RE = /^v(360|480|720|1080)$/;
const SEGMENT_RE = /^seg_\d{3}\.ts$/;
const SUBTITLE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?\.vtt$/;

export function normalizeStreamPath(parts: string[]): string | null {
  if (!Array.isArray(parts) || parts.length === 0) return null;
  for (const p of parts) {
    if (typeof p !== "string" || p.length === 0 || p.length > 80) return null;
    if (p === "." || p === ".." || p.includes("/") || p.includes("\\") || p.includes("\0") || p.includes("..")) return null;
  }
  if (parts.length === 1) {
    return parts[0] === "master.m3u8" ? "master.m3u8" : null;
  }
  if (parts.length === 2) {
    const [dir, file] = parts;
    if (VARIANT_RE.test(dir) && file === "index.m3u8") return `${dir}/${file}`;
    if (VARIANT_RE.test(dir) && SEGMENT_RE.test(file)) return `${dir}/${file}`;
    if (dir === "subs" && SUBTITLE_RE.test(file)) return `subs/${file}`;
  }
  return null;
}

export type StreamObject =
  | { ok: true; relative: string; contentType: string; body: Uint8Array<ArrayBuffer> };

export type StreamResult = StreamObject | "INVALID_TOKEN" | "INVALID_PATH" | "NOT_FOUND";

/**
 * Stream хүсэлтийг шалгаж, HLS объектыг буцаана.
 * Segment бүр дээр token-ийг дахин шалгаж, DB дахь ACTIVE session + lease + entitlement
 * хүчинтэй эсэхийг `validateStreamToken`-оор баталгаажуулна.
 */
export async function getStreamObject(token: string, parts: string[]): Promise<StreamResult> {
  const relative = normalizeStreamPath(parts);
  if (!relative) return "INVALID_PATH";
  const db = await getDb();
  const valid = await validateStreamToken(db, token);
  if (!valid) return "INVALID_TOKEN";
  const asset = await resolvePlaybackAsset(db, valid.session);
  if (!asset) return "NOT_FOUND";
  const baseKey = asset.hls_master_key || asset.storage_key;
  if (!baseKey || !baseKey.startsWith("private/")) return "NOT_FOUND";
  const key = `${baseKey.replace(/\/+$/, "")}/${relative}`;
  let full: string;
  try {
    full = resolveObjectPath(key);
  } catch {
    return "INVALID_PATH";
  }
  let body: Buffer;
  try {
    body = await fs.readFile(full);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "NOT_FOUND";
    throw err;
  }
  const copy = new Uint8Array(new ArrayBuffer(body.byteLength));
  copy.set(body);
  return { ok: true, relative, contentType: contentTypeForKey(relative), body: copy };
}

/** Зөвхөн дотоод тест/шалгалтад: playable path-ийн жагсаалт. */
export function listAllowedStreamPatterns(): string[] {
  return ["master.m3u8", "v{360|480|720|1080}/index.m3u8", "v{360|480|720|1080}/seg_NNN.ts", "subs/<lang>.vtt"];
}
