import fs from "node:fs/promises";
import path from "node:path";
import { getDb, type Db } from "../../src/server/db";
import { resolveObjectPath } from "../../src/server/storage";
import { recordOperationalEvent } from "../../src/server/audit";
import { sha256Hex } from "../../src/server/crypto";
import { transcodeToHls, verifyHlsPackage, probeMedia, type LogFn } from "./processor";

type JobRow = {
  id: string;
  movie_id: string | null;
  episode_id: string | null;
  kind: "TRANSCODE" | "PREPROCESSED_HLS";
  state: string;
  progress: number;
  source_key: string;
  source_filename: string | null;
  source_checksum: string | null;
  result_asset_id: string | null;
  error: string | null;
  logs: string[];
  attempts: number;
  created_by: string | null;
};

async function updateJob(db: Db, id: string, fields: Record<string, unknown>): Promise<void> {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(", ");
  await db.query(`UPDATE processing_jobs SET ${sets} WHERE id = $1`, [id, ...keys.map((k) => fields[k])]);
}

async function appendLog(db: Db, jobId: string, lines: string[]): Promise<void> {
  const res = await db.query<{ logs: string[] }>("SELECT logs FROM processing_jobs WHERE id = $1", [jobId]);
  const existing = Array.isArray(res.rows[0]?.logs) ? res.rows[0].logs : [];
  const merged = [...existing, ...lines].slice(-80);
  await db.query("UPDATE processing_jobs SET logs = $2::jsonb WHERE id = $1", [jobId, JSON.stringify(merged)]);
}

async function finalizeAsset(
  db: Db,
  job: JobRow,
  opts: {
    storageKey: string;
    durationSeconds: number;
    width: number;
    height: number;
    variants: { name: string; playlistKey: string; bandwidth: number; width: number; height: number }[];
    subtitleCopied: boolean;
    sourceSize: number;
  },
): Promise<string> {
  return db.transaction(async (tx) => {
    const asset = await tx.query<{ id: string }>(
      `INSERT INTO video_assets(movie_id, episode_id, kind, storage_provider, storage_key, hls_master_key, duration_seconds, width, height, status, source_filename, checksum)
       VALUES ($1,$2,'HLS','LOCAL',$3,'master.m3u8',$4,$5,$6,'READY',$7,$8) RETURNING id`,
      [job.movie_id, job.episode_id, opts.storageKey, opts.durationSeconds, opts.width, opts.height, job.source_filename, job.source_checksum ?? sha256Hex(`${job.id}:${opts.sourceSize}`)],
    );
    const assetId = asset.rows[0].id;
    for (const v of opts.variants) {
      await tx.query(
        "INSERT INTO video_variants(video_asset_id, name, width, height, bandwidth, playlist_key) VALUES ($1,$2,$3,$4,$5,$6)",
        [assetId, v.name, v.width, v.height, v.bandwidth, v.playlistKey],
      );
    }
    if (opts.subtitleCopied) {
      await tx.query("INSERT INTO subtitles(video_asset_id, language, label, storage_key, format) VALUES ($1,'mn','Монгол','subs/mn.vtt','vtt')", [assetId]);
    }
    if (job.episode_id) {
      await tx.query("UPDATE episodes SET video_asset_id = $1, updated_at = now() WHERE id = $2", [assetId, job.episode_id]);
    }
    await updateJob(tx, job.id, { state: "READY", progress: 100, result_asset_id: assetId, error: null, finished_at: new Date() });
    await tx.query(
      `INSERT INTO audit_logs(actor_id, actor_role, action, entity_type, entity_id, summary, after_state)
       VALUES ($1,'SYSTEM','PROCESSING_JOB_COMPLETED','processing_job',$2,$3,$4::jsonb)`,
      [job.created_by, job.id, `Видео боловсруулалт дууслаа (${opts.variants.map((v) => v.name).join(", ")})`, JSON.stringify({ assetId, variants: opts.variants.map((v) => v.name), durationSeconds: opts.durationSeconds })],
    );
    return assetId;
  });
}

/** Нэг job боловсруулна. Алдаа гарвал FAILED болгож, буцаана. */
export async function processJob(db: Db, job: JobRow): Promise<"READY" | "FAILED"> {
  const collected: string[] = [];
  const log: LogFn = (line) => {
    collected.push(`${new Date().toISOString()} ${line}`);
  };
  const flushLogs = async () => {
    if (collected.length > 0) {
      await appendLog(db, job.id, collected.splice(0, collected.length));
    }
  };
  try {
    let outputKey: string;
    let subtitleCopied = false;

    if (job.kind === "TRANSCODE") {
      const sourcePath = resolveObjectPath(job.source_key);
      const stat = await fs.stat(sourcePath);
      if (!stat.isFile() || stat.size === 0) throw new Error("SOURCE_FILE_MISSING");
      if (stat.size > 8 * 1024 * 1024 * 1024) throw new Error("SOURCE_TOO_LARGE");

      await updateJob(db, job.id, { state: "VALIDATING" });
      const probe = await probeMedia(sourcePath);
      log(`Source validated: ${probe.width}x${probe.height}, ${probe.durationSeconds}s`);
      await flushLogs();

      outputKey = `private/hls/${job.id}`;
      const outputDir = resolveObjectPath(outputKey + "/x");
      const outDir = path.dirname(outputDir);
      await fs.rm(outDir, { recursive: true, force: true });
      await updateJob(db, job.id, { state: "PROCESSING", progress: 2 });
      log(`Transcoding started: ${new Date().toISOString()}`);
      await flushLogs();

      let lastProgressWrite = 0;
      const result = await transcodeToHls({
        sourcePath,
        outputDir: outDir,
        onLog: log,
        onProgress: (pct) => {
          const now = Date.now();
          if (now - lastProgressWrite > 1200 || pct >= 92) {
            lastProgressWrite = now;
            db.query("UPDATE processing_jobs SET progress = $2, state = 'PROCESSING' WHERE id = $1", [job.id, Math.max(2, Math.min(92, pct))]).catch(() => undefined);
          }
        },
      });
      await flushLogs();

      await updateJob(db, job.id, { state: "PACKAGING", progress: 94 });
      // Sidecar монгол хадмал: source.key + ".vtt" байвал багцанд оруулна.
      const sidecar = sourcePath + ".vtt";
      const vttExists = await fs.stat(sidecar).then((s) => s.isFile() && s.size > 0).catch(() => false);
      if (vttExists) {
        await fs.mkdir(path.join(outDir, "subs"), { recursive: true });
        await fs.copyFile(sidecar, path.join(outDir, "subs", "mn.vtt"));
        subtitleCopied = true;
        log("Монгол хадмал (VTT) багцад нэмэгдлээ");
      }

      await updateJob(db, job.id, { state: "VERIFYING", progress: 96 });
      const verified = await verifyHlsPackage(outDir);
      log(`Package verified: ${verified.variants.length} variants, duration ${verified.durationSeconds}s`);
      await flushLogs();

      const assetId = await finalizeAsset(db, job, {
        storageKey: outputKey, durationSeconds: result.durationSeconds, width: result.width, height: result.height,
        variants: result.variants.map((v) => ({ name: v.name, playlistKey: v.playlistKey, bandwidth: v.bandwidth, width: v.width, height: v.height })),
        subtitleCopied, sourceSize: stat.size,
      });
      log(`READY: asset ${assetId}`);
      await flushLogs();
      // Амжилттай болсны дараа түр эх файлыг цэвэрлэнэ.
      await fs.rm(sourcePath, { force: true }).catch(() => undefined);
      return "READY";
    }

    // PREPROCESSED_HLS: админы байршуулсан бэлэн HLS багц (private/preprocessed/{jobId}/...)
    outputKey = `private/preprocessed/${job.id}`;
    const dir = path.dirname(resolveObjectPath(outputKey + "/x"));
    await updateJob(db, job.id, { state: "VALIDATING", progress: 10 });
    log("Бэлэн HLS багц шалгаж байна...");
    const verified = await verifyHlsPackage(dir);
    await updateJob(db, job.id, { state: "VERIFYING", progress: 70 });
    const subsPath = path.join(dir, "subs", "mn.vtt");
    const vttExists = await fs.stat(subsPath).then((s) => s.isFile() && s.size > 0).catch(() => false);
    log(`HLS багц хүчинтэй: ${verified.variants.length} хувилбар, ${verified.durationSeconds}s`);
    await flushLogs();
    await finalizeAsset(db, job, {
      storageKey: outputKey, durationSeconds: verified.durationSeconds, width: 0, height: 0,
      variants: verified.variants.map((v) => ({ name: v.name, playlistKey: v.playlistKey, bandwidth: v.bandwidth, width: v.width, height: v.height })),
      subtitleCopied: vttExists, sourceSize: 0,
    });
    return "READY";
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 1000) : "UNKNOWN_ERROR";
    log(`FAILED: ${message}`);
    const existing = await db.query<{ logs: string[] }>("SELECT logs FROM processing_jobs WHERE id = $1", [job.id]);
    const logs = [...(Array.isArray(existing.rows[0]?.logs) ? existing.rows[0].logs : []), ...collected].slice(-80);
    await updateJob(db, job.id, { state: "FAILED", error: message, logs: JSON.stringify(logs), finished_at: new Date() });
    await recordOperationalEvent(db, { level: "ERROR", event: "PROCESSING_JOB_FAILED", message, meta: { jobId: job.id, attempts: job.attempts } });
    return "FAILED";
  }
}

/** Дараалалаас нэг job атомаар авах. */
export async function claimNextJob(db: Db): Promise<JobRow | null> {
  const res = await db.query<JobRow>(
    `UPDATE processing_jobs SET state = 'UPLOADING', started_at = now(), attempts = attempts + 1, progress = 0, error = NULL
     WHERE id = (
       SELECT id FROM processing_jobs WHERE state = 'QUEUED' ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED
     ) AND state = 'QUEUED' RETURNING *`,
  );
  return res.rows[0] ?? null;
}

export async function runWorkerOnce(db: Db): Promise<number> {
  let processed = 0;
  for (;;) {
    const job = await claimNextJob(db);
    if (!job) break;
    console.log(`[worker] job ${job.id} (${job.kind}) → processing`);
    const state = await processJob(db, job);
    console.log(`[worker] job ${job.id} → ${state}`);
    processed++;
  }
  return processed;
}

async function main() {
  const once = process.argv.includes("--once");
  const db = await getDb();
  console.log(`[worker] AI Үлгэр video worker started (once=${once}, concurrency=1)`);
  if (once) {
    const n = await runWorkerOnce(db);
    console.log(`[worker] processed ${n} job(s)`);
    await db.close();
    return;
  }
  let stopping = false;
  process.on("SIGINT", () => { stopping = true; });
  process.on("SIGTERM", () => { stopping = true; });
  while (!stopping) {
    const n = await runWorkerOnce(db).catch((err) => {
      console.error("[worker] loop error:", err);
      return 0;
    });
    if (n === 0) await new Promise((r) => setTimeout(r, 2000));
  }
  await db.close();
}

if (process.argv[1] && /workers[\\/]video-processing[\\/]index\.(ts|js)$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error("[worker] fatal:", err);
    process.exit(1);
  });
}
