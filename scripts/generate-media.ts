/**
 * AI Үлгэр — seed контентын урлат ба HLS демо видео үүсгэнэ.
 * - Постер/backdrop: өөрсдийн процедур SVG (public/seed/...)
 * - Видео: FFmpeg-ээр 12 секундын 1080p синтетик клип үүсгэж, нэг удаа HLS (360/480/720/1080p) болгон
 *   транскодлож, бусад контентод хуулбарлана. Эхний киног бодит worker job-оор (claimNextJob → processJob) боловсруулна.
 * Дахин ажиллуулахад аюулгүй.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { getDb } from "../src/server/db";
import { resolveObjectPath } from "../src/server/storage";
import { sha256Hex } from "../src/server/crypto";
import { backdropSvg, posterSvg, type ArtSpec } from "../src/server/media/seed-art";
import { ffmpegPath, runProcess, SUBTITLE_TEMPLATE_VTT, verifyHlsPackage } from "../workers/video-processing/processor";
import { runWorkerOnce } from "../workers/video-processing/index";
import { SEED_MOVIES } from "./seed";

const CLIP_SECONDS = 12;

async function ensureSourceClip(sourceFull: string): Promise<void> {
  const exists = await fs.stat(sourceFull).then((s) => s.isFile() && s.size > 1000).catch(() => false);
  if (exists) return;
  await fs.mkdir(path.dirname(sourceFull), { recursive: true });
  console.log("[media] generating synthetic 1080p source clip via ffmpeg...");
  const res = await runProcess(ffmpegPath(), [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", `testsrc2=size=1920x1080:rate=24`,
    "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000",
    "-t", String(CLIP_SECONDS),
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-b:v", "3000k", "-g", "48",
    "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-shortest",
    sourceFull,
  ], { timeoutMs: 180_000 });
  if (res.code !== 0) throw new Error("ffmpeg source generation failed: " + res.stderr.slice(-600));
  const st = await fs.stat(sourceFull);
  console.log(`[media] source clip ready: ${(st.size / 1024 / 1024).toFixed(2)} MB`);
}

async function copyDir(src: string, dest: string): Promise<void> {
  await fs.rm(dest, { recursive: true, force: true });
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.cp(src, dest, { recursive: true });
}

async function insertAssetCopy(
  db: Awaited<ReturnType<typeof getDb>>,
  opts: { movieId: string; episodeId: string | null; storageKey: string; sourceFilename: string },
): Promise<string> {
  return db.transaction(async (tx) => {
    const ins = await tx.query<{ id: string }>(
      `INSERT INTO video_assets(movie_id, episode_id, kind, storage_provider, storage_key, hls_master_key, duration_seconds, width, height, status, source_filename, checksum)
       VALUES ($1,$2,'HLS','LOCAL',$3,'master.m3u8',12,1920,1080,'READY',$4,$5) RETURNING id`,
      [opts.movieId, opts.episodeId, opts.storageKey, opts.sourceFilename, sha256Hex(opts.storageKey)],
    );
    const assetId = ins.rows[0].id;
    for (const v of [
      { name: "360p", w: 640, h: 360, bw: 796000, key: "v360/index.m3u8" },
      { name: "480p", w: 854, h: 480, bw: 1328000, key: "v480/index.m3u8" },
      { name: "720p", w: 1280, h: 720, bw: 2528000, key: "v720/index.m3u8" },
      { name: "1080p", w: 1920, h: 1080, bw: 4692000, key: "v1080/index.m3u8" },
    ]) {
      await tx.query(
        "INSERT INTO video_variants(video_asset_id, name, width, height, bandwidth, playlist_key) VALUES ($1,$2,$3,$4,$5,$6)",
        [assetId, v.name, v.w, v.h, v.bw, v.key],
      );
    }
    await tx.query("INSERT INTO subtitles(video_asset_id, language, label, storage_key, format) VALUES ($1,'mn','Монгол','subs/mn.vtt','vtt')", [assetId]);
    if (opts.episodeId) {
      await tx.query("UPDATE episodes SET video_asset_id = $1, updated_at = now() WHERE id = $2", [assetId, opts.episodeId]);
    }
    return assetId;
  });
}

async function main() {
  const db = await getDb();
  const storageRoot = path.dirname(path.dirname(resolveObjectPath("tmp/x")));
  const publicDir = path.resolve(process.cwd(), "public", "seed");

  // 1) SVG art for all seed movies
  for (const m of SEED_MOVIES) {
    const spec: ArtSpec = { title: m.title, motif: m.motif, palette: m.palette, seed: m.seed };
    await fs.mkdir(path.join(publicDir, "posters"), { recursive: true });
    await fs.mkdir(path.join(publicDir, "backdrops"), { recursive: true });
    await fs.writeFile(path.join(publicDir, "posters", `${m.slug}.svg`), posterSvg(spec), "utf8");
    await fs.writeFile(path.join(publicDir, "backdrops", `${m.slug}.svg`), backdropSvg(spec), "utf8");
  }
  console.log(`[media] SVG posters/backdrops written: ${SEED_MOVIES.length}`);

  if (process.env.SKIP_VIDEO === "1") {
    console.log("[media] SKIP_VIDEO=1 — video generation skipped");
    await db.close();
    return;
  }

  // 2) Synthetic source + subtitle sidecar
  const sourceKey = "tmp/seed-source.mp4";
  const sourceFull = resolveObjectPath(sourceKey);
  await ensureSourceClip(sourceFull);
  const sidecar = sourceFull + ".vtt";
  const sidecarOk = await fs.stat(sidecar).then((s) => s.isFile() && s.size > 20).catch(() => false);
  if (!sidecarOk) await fs.writeFile(sidecar, SUBTITLE_TEMPLATE_VTT, "utf8");

  // 3) Playable movies in seed order
  const playable = (await db.query<{ id: string; slug: string; title: string; type: string }>(
    "SELECT id, slug, title, type FROM movies WHERE is_coming_soon = false AND deleted_at IS NULL ORDER BY created_at ASC, slug ASC",
  )).rows;
  if (playable.length === 0) throw new Error("No playable seed movies found. Run db:seed first.");

  const findMovieAsset = async (movieId: string) =>
    (await db.query<{ id: string; storage_key: string }>(
      "SELECT id, storage_key FROM video_assets WHERE movie_id = $1 AND status = 'READY' ORDER BY created_at ASC LIMIT 1",
      [movieId],
    )).rows[0] ?? null;

  const first = playable[0];
  let masterKey: string;
  let firstAsset = await findMovieAsset(first.id);

  if (!firstAsset) {
    // Бодит worker дараалал: seed job → claimNextJob → transcodeToHls → verifyHlsPackage → video_assets
    const admin = (await db.query<{ id: string }>("SELECT id FROM profiles WHERE role_code = 'SUPER_ADMIN' ORDER BY created_at ASC LIMIT 1")).rows[0];
    const job = await db.query<{ id: string }>(
      `INSERT INTO processing_jobs(movie_id, episode_id, kind, state, source_key, source_filename, created_by)
       VALUES ($1,NULL,'TRANSCODE','QUEUED',$2,'seed-demo.mp4',$3) RETURNING id`,
      [first.id, sourceKey, admin?.id ?? null],
    );
    console.log(`[media] queued worker job ${job.rows[0].id} for "${first.title}" — running worker...`);
    const processed = await runWorkerOnce(db);
    if (processed !== 1) throw new Error("Worker did not process the queued seed job");
    const done = (await db.query<{ state: string; error: string | null; result_asset_id: string | null }>(
      "SELECT state, error, result_asset_id FROM processing_jobs WHERE id = $1",
      [job.rows[0].id],
    )).rows[0];
    if (done.state !== "READY" || !done.result_asset_id) throw new Error(`Seed worker job failed: ${done.error ?? done.state}`);
    firstAsset = await findMovieAsset(first.id);
    if (!firstAsset) throw new Error("Worker finished but no READY asset row found");
    await ensureSourceClip(sourceFull); // source removed by worker; restore for potential re-runs
  }
  masterKey = firstAsset.storage_key;
  console.log(`[media] master HLS package: ${masterKey}`);

  const masterDir = path.dirname(resolveObjectPath(masterKey + "/x"));
  // Sidecar might be missing if worker ran earlier and source was cleaned; ensure master has subs.
  const masterSubs = path.join(masterDir, "subs", "mn.vtt");
  const hasSubs = await fs.stat(masterSubs).then((s) => s.size > 20).catch(() => false);
  if (!hasSubs) {
    await fs.mkdir(path.dirname(masterSubs), { recursive: true });
    await fs.writeFile(masterSubs, SUBTITLE_TEMPLATE_VTT, "utf8");
    await db.query(
      "INSERT INTO subtitles(video_asset_id, language, label, storage_key, format) SELECT $1,'mn','Монгол','subs/mn.vtt','vtt' WHERE NOT EXISTS (SELECT 1 FROM subtitles WHERE video_asset_id = $1 AND language = 'mn')",
      [firstAsset.id],
    );
  }
  const masterCheck = await verifyHlsPackage(masterDir);
  console.log(`[media] master verified: ${masterCheck.variants.length} variants, ${masterCheck.durationSeconds}s`);

  let made = 0;
  const targets = playable;
  for (const mv of targets) {
    if (mv.type === "SERIES") {
      const eps = (await db.query<{ id: string; season_number: number; episode_number: number; title: string; video_asset_id: string | null }>(
        `SELECT e.id, s.season_number, e.episode_number, e.title, e.video_asset_id
         FROM episodes e JOIN seasons s ON s.id = e.season_id
         WHERE e.movie_id = $1 AND e.status = 'PUBLISHED' ORDER BY s.season_number, e.episode_number`,
        [mv.id],
      )).rows;
      for (const ep of eps) {
        if (ep.video_asset_id) continue;
        const key = `private/hls/seed-${mv.slug}-s${ep.season_number}e${ep.episode_number}`;
        await copyDir(masterDir, path.dirname(resolveObjectPath(key + "/x")));
        await insertAssetCopy(db, { movieId: mv.id, episodeId: ep.id, storageKey: key, sourceFilename: `seed-${mv.slug}-s${ep.season_number}e${ep.episode_number}.mp4` });
        made++;
      }
    } else {
      if (mv.id === first.id) continue;
      if (await findMovieAsset(mv.id)) continue;
      const key = `private/hls/seed-${mv.slug}`;
      await copyDir(masterDir, path.dirname(resolveObjectPath(key + "/x")));
      await insertAssetCopy(db, { movieId: mv.id, episodeId: null, storageKey: key, sourceFilename: `seed-${mv.slug}.mp4` });
      made++;
    }
  }
  // Update movie durations to the real asset duration (12s demo clip) where null.
  await db.query("UPDATE movies m SET duration_seconds = 12 WHERE duration_seconds IS NULL AND EXISTS (SELECT 1 FROM video_assets a WHERE a.movie_id = m.id AND a.status = 'READY')");
  await db.query(
    "UPDATE episodes e SET duration_seconds = 12 WHERE duration_seconds IS NULL AND video_asset_id IS NOT NULL",
  );

  console.log(`[media] HLS copies created: ${made}; storage root: ${storageRoot}`);
  await db.close();
}

main().catch((err) => {
  console.error("[media] failed:", err);
  process.exit(1);
});
