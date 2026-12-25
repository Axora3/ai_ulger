import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { AppError } from "@/server/errors";
import { fail, ok } from "@/server/http";
import { resolveObjectPath } from "@/server/storage";
import { RUNTIME } from "@/lib/constants";
import { createMediaJob, looksLikeVideoContainer, videoExtFor } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Видео эх файлыг raw body хэлбэрээр (application/octet-stream) хүлээж авна.
 * Headers: x-filename (encodeURIComponent), x-movie-id, x-episode-id (сонголтоор).
 * Файлыг эхлээд private/uploads/ дотор бичиж, magic byte-аар шалгаад processing_jobs-д QUEUED болгон оруулна.
 */
export async function POST(req: Request) {
  let destPath: string | null = null;
  try {
    const auth = await requirePermission("media.upload");
    const db = await getDb();
    const filenameRaw = req.headers.get("x-filename") ?? "";
    let filename: string;
    try {
      filename = decodeURIComponent(filenameRaw).trim();
    } catch {
      throw new AppError("VALIDATION_ERROR", 400, { field: "x-filename" });
    }
    const ext = videoExtFor(filename);
    if (!ext) throw new AppError("UPLOAD_INVALID", 400, { reason: "allowed: mp4, mov, mkv, webm" });
    const movieId = req.headers.get("x-movie-id") ?? "";
    const episodeId = req.headers.get("x-episode-id") || null;
    if (!/^[0-9a-f-]{36}$/i.test(movieId)) throw new AppError("VALIDATION_ERROR", 400, { field: "x-movie-id" });
    if (episodeId && !/^[0-9a-f-]{36}$/i.test(episodeId)) throw new AppError("VALIDATION_ERROR", 400, { field: "x-episode-id" });
    const lengthHeader = Number(req.headers.get("content-length") ?? "");
    if (!req.body) throw new AppError("UPLOAD_INVALID", 400, { reason: "empty body" });
    if (Number.isFinite(lengthHeader) && lengthHeader > RUNTIME.MAX_VIDEO_BYTES) throw new AppError("UPLOAD_TOO_LARGE", 413, { maxBytes: RUNTIME.MAX_VIDEO_BYTES });

    const sourceKey = `private/uploads/${crypto.randomUUID()}${ext}`;
    destPath = resolveObjectPath(sourceKey);
    await fsp.mkdir(path.dirname(destPath), { recursive: true });
    const hash = crypto.createHash("sha256");
    let size = 0;
    let head = Buffer.alloc(0);
    const nodeStream = Readable.fromWeb(req.body as import("node:stream/web").ReadableStream<Uint8Array>);
    nodeStream.on("data", (chunk: Buffer) => {
      hash.update(chunk);
      size += chunk.length;
      if (head.length < 64) head = Buffer.concat([head, chunk.subarray(0, 64 - head.length)]);
      if (size > RUNTIME.MAX_VIDEO_BYTES) nodeStream.destroy(new AppError("UPLOAD_TOO_LARGE", 413));
    });
    try {
      await pipeline(nodeStream, fs.createWriteStream(destPath));
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError("UPLOAD_INVALID", 400, { reason: "stream_failed" });
    }
    if (size === 0) throw new AppError("UPLOAD_INVALID", 400, { reason: "empty file" });
    if (!looksLikeVideoContainer(head, ext)) throw new AppError("UPLOAD_INVALID", 400, { reason: "file content does not match video container" });
    const job = await createMediaJob(db, { id: auth.user.id, role: auth.user.role_code }, {
      movieId, episodeId, originalFilename: filename, sizeBytes: size, checksum: hash.digest("hex"), sourceKey,
    });
    return ok({ jobId: job.id, state: "QUEUED", sizeBytes: size, next: "Run worker: npm run worker (or worker:once) to transcode." }, { status: 201 });
  } catch (err) {
    if (destPath) await fsp.rm(destPath, { force: true }).catch(() => undefined);
    return fail(err);
  }
}
