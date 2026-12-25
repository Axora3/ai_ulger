import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export function ffmpegPath(): string {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  const p = require("ffmpeg-static") as string | null;
  if (!p) throw new Error("FFMPEG_NOT_FOUND");
  return p;
}

export function ffprobePath(): string {
  if (process.env.FFPROBE_PATH) return process.env.FFPROBE_PATH;
  const p = require("ffprobe-static") as { path: string };
  return p.path;
}

export type LogFn = (line: string) => void;

/** Shell-гүйгээр ffmpeg/ffprobe ажиллуулна (command injection-оос хамгаална). */
export function runProcess(bin: string, args: string[], opts: { onStdout?: (line: string) => void; timeoutMs?: number } = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { shell: false, windowsHide: true });
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          killed = true;
          child.kill("SIGKILL");
        }, opts.timeoutMs)
      : null;
    child.stdout.on("data", (d: Buffer) => {
      const s = d.toString();
      stdout += s;
      if (opts.onStdout) for (const line of s.split(/\r?\n/)) if (line.trim()) opts.onStdout(line.trim());
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
      if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
    });
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (killed) return reject(new Error("PROCESS_TIMEOUT"));
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export type ProbeResult = {
  durationSeconds: number;
  width: number;
  height: number;
  videoCodec: string | null;
  audioCodec: string | null;
  hasVideo: boolean;
  hasAudio: boolean;
  formatName: string;
};

/** FFprobe validation: файл бодит видео эсэх, үргэлжлэх хугацаа, resolution, codec. */
export async function probeMedia(filePath: string): Promise<ProbeResult> {
  const res = await runProcess(
    ffprobePath(),
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath],
    { timeoutMs: 60_000 },
  );
  if (res.code !== 0) throw new Error(`FFPROBE_FAILED: ${res.stderr.slice(0, 300)}`);
  const json = JSON.parse(res.stdout) as { format?: { duration?: string; format_name?: string }; streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; duration?: string }> };
  const streams = json.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");
  const duration = Number(json.format?.duration ?? video?.duration ?? 0);
  if (!video || !Number.isFinite(duration) || duration <= 0) throw new Error("INVALID_MEDIA: video stream эсвэл duration олдсонгүй");
  return {
    durationSeconds: Math.round(duration * 100) / 100,
    width: Number(video.width ?? 0),
    height: Number(video.height ?? 0),
    videoCodec: video.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    hasVideo: true,
    hasAudio: Boolean(audio),
    formatName: json.format?.format_name ?? "",
  };
}

export type VariantSpec = { name: string; width: number; height: number; videoBitrateKbps: number; audioBitrateKbps: number };

const LADDER: VariantSpec[] = [
  { name: "360p", width: 640, height: 360, videoBitrateKbps: 700, audioBitrateKbps: 96 },
  { name: "480p", width: 854, height: 480, videoBitrateKbps: 1200, audioBitrateKbps: 128 },
  { name: "720p", width: 1280, height: 720, videoBitrateKbps: 2400, audioBitrateKbps: 128 },
  { name: "1080p", width: 1920, height: 1080, videoBitrateKbps: 4500, audioBitrateKbps: 192 },
];

/** Эх видеоноос өндөр resolution руу upscale хийхгүй. */
export function buildLadder(sourceWidth: number, sourceHeight: number): VariantSpec[] {
  const fit = LADDER.filter((v) => v.height <= sourceHeight).map((v) => {
    const ratio = sourceWidth / sourceHeight;
    // Хэт өргөн/нарийн видеог харьцаа алдалгүй багтаана, тэгш тоо руу дугуйруулна.
    const scaledW = Math.min(v.width, Math.round((v.height * ratio) / 2) * 2);
    const scaledH = v.height;
    return { ...v, width: scaledW, height: scaledH };
  });
  if (fit.length === 0) {
    // 360p-ээс бага эх видео: эх resolution-оор нь нэг хувилбар.
    const h = Math.max(2, Math.floor(sourceHeight / 2) * 2);
    const w = Math.max(2, Math.floor(((h * sourceWidth) / sourceHeight) / 2) * 2);
    return [{ name: `${h}p`, width: w, height: h, videoBitrateKbps: 500, audioBitrateKbps: 96 }];
  }
  return fit;
}

export type TranscodeResult = {
  durationSeconds: number;
  width: number;
  height: number;
  videoCodec: string | null;
  audioCodec: string | null;
  variants: { name: string; width: number; height: number; bandwidth: number; playlistKey: string; segmentCount: number }[];
  posterKey: string;
};

/**
 * MP4 → HLS (variant playlists + master + thumbnail). Long-running; worker process дотор л ажиллана.
 */
export async function transcodeToHls(input: {
  sourcePath: string;
  outputDir: string;
  posterTimeSeconds?: number;
  onProgress?: (percent: number) => void;
  onLog?: LogFn;
}): Promise<TranscodeResult> {
  const log = input.onLog ?? (() => undefined);
  const probe = await probeMedia(input.sourcePath);
  log(`FFprobe OK: ${probe.width}x${probe.height}, ${probe.durationSeconds}s, ${probe.videoCodec}/${probe.audioCodec ?? "no-audio"}`);
  if (probe.durationSeconds > 6 * 3600) throw new Error("VIDEO_TOO_LONG");
  const ladder = buildLadder(probe.width, probe.height);
  await fsp.mkdir(input.outputDir, { recursive: true });
  const variants: TranscodeResult["variants"] = [];
  const totalSteps = ladder.length;
  let idx = 0;
  for (const v of ladder) {
    const dirName = v.name;
    const dir = path.join(input.outputDir, "v" + dirName.replace("p", ""));
    await fsp.mkdir(dir, { recursive: true });
    log(`Transcoding ${v.name} (${v.width}x${v.height})`);
    const args = [
      "-y", "-hide_banner", "-loglevel", "error",
      "-i", input.sourcePath,
      "-vf", `scale=${v.width}:${v.height}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`,
      "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-pix_fmt", "yuv420p",
      "-b:v", `${v.videoBitrateKbps}k`, "-maxrate", `${Math.round(v.videoBitrateKbps * 1.2)}k`, "-bufsize", `${v.videoBitrateKbps * 2}k`,
      "-g", "48", "-keyint_min", "48", "-sc_threshold", "0",
      ...(probe.hasAudio ? ["-c:a", "aac", "-b:a", `${v.audioBitrateKbps}k`, "-ac", "2", "-ar", "48000"] : ["-an"]),
      "-hls_time", "4", "-hls_playlist_type", "vod", "-hls_segment_filename", path.join(dir, "seg_%03d.ts"),
      "-progress", "pipe:1", "-nostats",
      path.join(dir, "index.m3u8"),
    ];
    const basePct = (idx / totalSteps) * 88 + 4;
    const spanPct = (1 / totalSteps) * 88;
    const res = await runProcess(ffmpegPath(), args, {
      timeoutMs: 30 * 60_000,
      onStdout: (line) => {
        const m = line.match(/^out_time_ms=(\d+)/);
        if (m) {
          const sec = Number(m[1]) / 1_000_000;
          const frac = Math.min(1, sec / probe.durationSeconds);
          input.onProgress?.(Math.min(92, Math.round(basePct + frac * spanPct)));
        }
      },
    });
    if (res.code !== 0) throw new Error(`FFMPEG_FAILED(${v.name}): ${res.stderr.slice(-500)}`);
    const segs = (await fsp.readdir(dir)).filter((f) => f.endsWith(".ts"));
    if (segs.length === 0) throw new Error(`NO_SEGMENTS(${v.name})`);
    variants.push({
      name: v.name, width: v.width, height: v.height,
      bandwidth: (v.videoBitrateKbps + (probe.hasAudio ? v.audioBitrateKbps : 0)) * 1000,
      playlistKey: `v${v.name.replace("p", "")}/index.m3u8`,
      segmentCount: segs.length,
    });
    idx++;
    input.onProgress?.(Math.min(93, Math.round(((idx) / totalSteps) * 88 + 4)));
  }

  // Master playlist
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3"];
  for (const v of variants) {
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${v.bandwidth},RESOLUTION=${v.width}x${v.height},NAME="${v.name}"`);
    lines.push(v.playlistKey);
  }
  await fsp.writeFile(path.join(input.outputDir, "master.m3u8"), lines.join("\n") + "\n", "utf8");

  // Thumbnail (auto)
  const posterTime = Math.min(probe.durationSeconds * 0.25, input.posterTimeSeconds ?? 3);
  const posterFile = path.join(input.outputDir, "poster.jpg");
  const thumb = await runProcess(
    ffmpegPath(),
    ["-y", "-hide_banner", "-loglevel", "error", "-ss", String(Math.max(0, posterTime)), "-i", input.sourcePath, "-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "3", posterFile],
    { timeoutMs: 60_000 },
  );
  if (thumb.code !== 0 || !fs.existsSync(posterFile)) throw new Error("THUMBNAIL_FAILED: " + thumb.stderr.slice(-200));

  return {
    durationSeconds: probe.durationSeconds, width: probe.width, height: probe.height,
    videoCodec: probe.videoCodec, audioCodec: probe.audioCodec, variants, posterKey: "poster.jpg",
  };
}

/** HLS багц бүрэн эсэхийг шалгана: master, playlists, segment files, durations. */
export async function verifyHlsPackage(dir: string): Promise<{ durationSeconds: number; variants: { name: string; playlistKey: string; bandwidth: number; segmentCount: number; width: number; height: number }[] }> {
  const masterPath = path.join(dir, "master.m3u8");
  const master = await fsp.readFile(masterPath, "utf8");
  if (!master.startsWith("#EXTM3U")) throw new Error("INVALID_MASTER_PLAYLIST");
  const lines = master.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const variants: { name: string; playlistKey: string; bandwidth: number; segmentCount: number; width: number; height: number }[] = [];
  let maxDuration = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("#EXT-X-STREAM-INF")) continue;
    const uri = lines[i + 1];
    if (!uri || uri.startsWith("#")) throw new Error("MISSING_VARIANT_URI");
    if (uri.includes("..") || path.isAbsolute(uri)) throw new Error("UNSAFE_PLAYLIST_URI");
    const bw = Number(lines[i].match(/BANDWIDTH=(\d+)/)?.[1] ?? 0);
    const name = lines[i].match(/NAME="([^"]+)"/)?.[1] ?? uri;
    const resMatch = lines[i].match(/RESOLUTION=(\d+)x(\d+)/);
    const vWidth = Number(resMatch?.[1] ?? 0);
    const vHeight = Number(resMatch?.[2] ?? 0);
    const playlistPath = path.join(dir, uri);
    const playlist = await fsp.readFile(playlistPath, "utf8");
    if (!playlist.startsWith("#EXTM3U")) throw new Error(`INVALID_VARIANT_PLAYLIST:${uri}`);
    const playlistLines = playlist.split(/\r?\n/).map((l) => l.trim());
    const segLines = playlistLines.filter((l) => l && !l.startsWith("#"));
    if (segLines.length === 0) throw new Error(`NO_SEGMENTS:${uri}`);
    for (const seg of segLines) {
      if (seg.includes("..") || path.isAbsolute(seg) || !seg.endsWith(".ts")) throw new Error(`INVALID_SEGMENT_URI:${seg}`);
      const st = await fsp.stat(path.join(path.dirname(playlistPath), seg)).catch(() => null);
      if (!st || st.size === 0) throw new Error(`MISSING_SEGMENT:${seg}`);
    }
    // VOD хугацааг EXTINF мөрүүдээс тооцно (ffprobe нь Windows дээр бүтэн замтай HLS master-ийг уншиж чаддаггүй).
    let duration = 0;
    for (const l of playlistLines) {
      const m = l.match(/^#EXTINF:([0-9.]+)/);
      if (m) duration += Number(m[1]);
    }
    if (!Number.isFinite(duration) || duration <= 0) throw new Error(`INVALID_HLS_DURATION:${uri}`);
    maxDuration = Math.max(maxDuration, duration);
    variants.push({ name, playlistKey: uri, bandwidth: bw, segmentCount: segLines.length, width: vWidth, height: vHeight });
  }
  if (variants.length === 0) throw new Error("NO_VARIANTS");
  return { durationSeconds: Math.round(maxDuration * 100) / 100, variants };
}

export const SUBTITLE_TEMPLATE_VTT = `WEBVTT

00:00:00.500 --> 00:00:04.000
AI Үлгэр — туршилтын видео. Энэхүү контент нь платформын туршилтад зориулсан эх хувилбар юм.

00:00:04.500 --> 00:00:09.000
Монгол хадмал орчуулга тоглуулагчид бодитоор ажиллаж байгааг харуулж байна.

00:00:09.500 --> 00:00:14.000
Та үзэж байсан хэсгээсээ үргэлжлүүлэн үзэх боломжтой.

00:00:14.500 --> 00:00:19.000
Хязгааргүй төсөөлөл. Шинэ ертөнц.
`;
