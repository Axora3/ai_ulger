import type { Db } from "../db";
import { isUniqueViolation } from "../db";
import { AppError } from "../errors";
import { hmacHex, safeEqual } from "../crypto";
import { decideAccess } from "@/lib/access";
import { RUNTIME } from "@/lib/constants";
import type { EntitlementRow, EpisodeRow, MovieRow } from "./rows";

export type PlaybackSessionRow = {
  id: string;
  user_id: string;
  device_id: string;
  session_id: string | null;
  movie_id: string;
  episode_id: string | null;
  entitlement_id: string | null;
  status: "ACTIVE" | "ENDED" | "REVOKED" | "EXPIRED";
  lease_expires_at: string;
  started_at: string;
  last_heartbeat_at: string;
  ended_at: string | null;
  end_reason: string | null;
};

export type VideoAssetRow = {
  id: string;
  movie_id: string | null;
  episode_id: string | null;
  kind: "HLS" | "MP4";
  storage_provider: string;
  storage_key: string;
  hls_master_key: string | null;
  duration_seconds: string | number | null;
  width: number | null;
  height: number | null;
  status: string;
};

const LEASE_MS = RUNTIME.PLAYBACK_LEASE_SECONDS * 1000;

// ───────────────────────── Signed playback tokens ─────────────────────────
function sign(sessionId: string, userId: string, deviceId: string, exp: number): string {
  return hmacHex("playback-token", `${sessionId}:${userId}:${deviceId}:${exp}`);
}

export function issuePlaybackToken(session: { id: string; user_id: string; device_id: string }, ttlMs = RUNTIME.PLAYBACK_TOKEN_TTL_SECONDS * 1000): string {
  const exp = Date.now() + ttlMs;
  return `ps1.${session.id}.${session.user_id}.${session.device_id}.${exp}.${sign(session.id, session.user_id, session.device_id, exp)}`;
}

export function parsePlaybackToken(token: string): { sessionId: string; userId: string; deviceId: string; exp: number } | null {
  const parts = token.split(".");
  if (parts.length !== 6 || parts[0] !== "ps1") return null;
  const [, sessionId, userId, deviceId, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!sessionId || !userId || !deviceId || !Number.isFinite(exp) || exp <= Date.now()) return null;
  if (!safeEqual(sig, sign(sessionId, userId, deviceId, exp))) return null;
  return { sessionId, userId, deviceId, exp };
}

/** Segment бүрийн authorization boundary: token гарын үсэг + DB дахь session/lease/entitlement шалгалт. */
export async function validateStreamToken(db: Db, token: string): Promise<{ session: PlaybackSessionRow } | null> {
  const parsed = parsePlaybackToken(token);
  if (!parsed) return null;
  const res = await db.query<PlaybackSessionRow>(
    `SELECT * FROM playback_sessions WHERE id = $1 AND user_id = $2 AND device_id = $3 AND status = 'ACTIVE' AND lease_expires_at > now()`,
    [parsed.sessionId, parsed.userId, parsed.deviceId],
  );
  if (res.rows.length === 0) return null;
  return { session: res.rows[0] };
}

export async function resolvePlaybackAsset(db: Db, session: PlaybackSessionRow): Promise<VideoAssetRow | null> {
  if (session.episode_id) {
    const ep = await db.query<{ video_asset_id: string | null }>("SELECT video_asset_id FROM episodes WHERE id = $1", [session.episode_id]);
    const assetId = ep.rows[0]?.video_asset_id;
    if (!assetId) return null;
    const a = await db.query<VideoAssetRow>("SELECT * FROM video_assets WHERE id = $1 AND status = 'READY'", [assetId]);
    return a.rows[0] ?? null;
  }
  const a = await db.query<VideoAssetRow>(
    "SELECT * FROM video_assets WHERE movie_id = $1 AND episode_id IS NULL AND status = 'READY' ORDER BY created_at DESC LIMIT 1",
    [session.movie_id],
  );
  return a.rows[0] ?? null;
}

// ───────────────────────── Authorize / lease / heartbeat ─────────────────────────
export type AuthorizeInput = {
  userId: string;
  deviceId: string;
  userSessionId?: string | null;
  movieId: string;
  episodeId?: string | null;
  takeover?: boolean;
  ipHash?: string | null;
  userAgent?: string | null;
};

export type AuthorizeResult =
  | { blocked: true; reason: "CONCURRENT_STREAM"; active: { deviceId: string; deviceName: string; movieId: string; movieTitle: string; episodeId: string | null; startedAt: string; lastHeartbeatAt: string; leaseExpiresAt: string } }
  | {
      blocked: false;
      reused: boolean;
      tookOver: boolean;
      session: PlaybackSessionRow;
      token: string;
      leaseExpiresAt: string;
      leaseSeconds: number;
      playback: PlaybackPayload;
      accessReason: string;
    };

export type PlaybackPayload = {
  movieId: string;
  movieTitle: string;
  movieSlug: string;
  episodeId: string | null;
  episodeTitle: string | null;
  episodeNumber: number | null;
  seasonNumber: number | null;
  assetId: string;
  durationSeconds: number;
  subtitles: { label: string; language: string; url: string; key: string }[];
  introStartSeconds: number | null;
  introEndSeconds: number | null;
  nextEpisodeId: string | null;
  prevEpisodeId: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  streamBase: string;
};

async function buildPlaybackPayload(db: Db, session: PlaybackSessionRow, asset: VideoAssetRow, token: string): Promise<PlaybackPayload> {
  const movieRes = await db.query<MovieRow>("SELECT * FROM movies WHERE id = $1", [session.movie_id]);
  const movie = movieRes.rows[0];
  const subs = await db.query<{ label: string; language: string; storage_key: string }>(
    "SELECT label, language, storage_key FROM subtitles WHERE video_asset_id = $1 ORDER BY created_at ASC",
    [asset.id],
  );
  let episode: (EpisodeRow & { season_number: number }) | null = null;
  let nextEpisodeId: string | null = null;
  let prevEpisodeId: string | null = null;
  if (session.episode_id) {
    const epRes = await db.query<EpisodeRow & { season_number: number }>(
      `SELECT e.*, s.season_number FROM episodes e JOIN seasons s ON s.id = e.season_id WHERE e.id = $1`,
      [session.episode_id],
    );
    episode = epRes.rows[0] ?? null;
    const all = await db.query<{ id: string }>(
      `SELECT e.id FROM episodes e JOIN seasons s ON s.id = e.season_id
       WHERE e.movie_id = $1 AND e.status = 'PUBLISHED' AND e.video_asset_id IS NOT NULL
       ORDER BY s.season_number ASC, e.episode_number ASC`,
      [session.movie_id],
    );
    const idx = all.rows.findIndex((r) => r.id === session.episode_id);
    prevEpisodeId = idx > 0 ? all.rows[idx - 1].id : null;
    nextEpisodeId = idx >= 0 && idx < all.rows.length - 1 ? all.rows[idx + 1].id : null;
  }
  const introStart = episode?.intro_start_seconds ?? movie?.intro_start_seconds ?? null;
  const introEnd = episode?.intro_end_seconds ?? movie?.intro_end_seconds ?? null;
  return {
    movieId: movie.id,
    movieTitle: movie.title,
    movieSlug: movie.slug,
    episodeId: episode?.id ?? null,
    episodeTitle: episode?.title ?? null,
    episodeNumber: episode?.episode_number ?? null,
    seasonNumber: episode?.season_number ?? null,
    assetId: asset.id,
    durationSeconds: Number(asset.duration_seconds ?? episode?.duration_seconds ?? movie.duration_seconds ?? 0),
    subtitles: subs.rows.map((s) => ({
      label: s.label, language: s.language, key: s.storage_key,
      url: `/api/stream/${token}/subs/${s.storage_key.split("/").pop()}`,
    })),
    introStartSeconds: introStart,
    introEndSeconds: introEnd,
    nextEpisodeId,
    prevEpisodeId,
    posterUrl: movie.poster_url,
    backdropUrl: movie.backdrop_url,
    streamBase: `/api/stream/${token}`,
  };
}

async function resolveEpisode(tx: Db, movie: MovieRow, episodeId?: string | null): Promise<(EpisodeRow & { season_number: number }) | null> {
  if (movie.type !== "SERIES") return null;
  if (episodeId) {
    const res = await tx.query<EpisodeRow & { season_number: number }>(
      `SELECT e.*, s.season_number FROM episodes e JOIN seasons s ON s.id = e.season_id
       WHERE e.id = $1 AND e.movie_id = $2 AND e.status = 'PUBLISHED' AND e.video_asset_id IS NOT NULL`,
      [episodeId, movie.id],
    );
    if (res.rows.length === 0) throw new AppError("CONTENT_NOT_AVAILABLE", 404);
    return res.rows[0];
  }
  const res = await tx.query<EpisodeRow & { season_number: number }>(
    `SELECT e.*, s.season_number FROM episodes e JOIN seasons s ON s.id = e.season_id
     WHERE e.movie_id = $1 AND e.status = 'PUBLISHED' AND e.video_asset_id IS NOT NULL
     ORDER BY s.season_number ASC, e.episode_number ASC LIMIT 1`,
    [movie.id],
  );
  if (res.rows.length === 0) throw new AppError("CONTENT_NOT_AVAILABLE", 404);
  return res.rows[0];
}

async function resolveAsset(tx: Db, movie: MovieRow, episode: EpisodeRow | null): Promise<VideoAssetRow> {
  if (episode) {
    const a = await tx.query<VideoAssetRow>("SELECT * FROM video_assets WHERE id = $1 AND status = 'READY'", [episode.video_asset_id]);
    if (a.rows.length === 0) throw new AppError("CONTENT_NOT_AVAILABLE", 409, { reason: "video_not_ready" });
    return a.rows[0];
  }
  const a = await tx.query<VideoAssetRow>(
    "SELECT * FROM video_assets WHERE movie_id = $1 AND episode_id IS NULL AND status = 'READY' ORDER BY created_at DESC LIMIT 1",
    [movie.id],
  );
  if (a.rows.length === 0) throw new AppError("CONTENT_NOT_AVAILABLE", 409, { reason: "video_not_ready" });
  return a.rows[0];
}

/**
 * Playback эхлүүлэх/үргэлжлүүлэх. Нэг хэрэглэгчид нэг л ACTIVE playback session байна.
 * - Stale lease-ийг эхлээд дуусгана.
 * - Өөр төхөөрөмж/контент дээр идэвхтэй байвал CONCURRENT_STREAM буцаана (takeover=true бол л цуцалж шилжинэ).
 * - Профайлын мөрийг FOR UPDATE түгжиж, partial unique index-ээр race condition-оос хамгаална.
 */
export async function authorizePlayback(db: Db, input: AuthorizeInput): Promise<AuthorizeResult> {
  const now = new Date();
  const attempt = async (): Promise<AuthorizeResult> =>
    db.transaction(async (tx) => {
      await tx.query("SELECT id FROM profiles WHERE id = $1 FOR UPDATE", [input.userId]);

      const mv = await tx.query<MovieRow>("SELECT * FROM movies WHERE id = $1 AND deleted_at IS NULL", [input.movieId]);
      if (mv.rows.length === 0) throw new AppError("NOT_FOUND", 404);
      const movie = mv.rows[0];
      const episode = await resolveEpisode(tx, movie, input.episodeId);
      const ents = (await tx.query<EntitlementRow>("SELECT * FROM entitlements WHERE user_id = $1", [input.userId])).rows;
      const decision = decideAccess({ movie, episode, entitlements: ents, now });
      if (!decision.canWatch) {
        if (decision.reason === "PAYMENT_REQUIRED") throw new AppError("ACCESS_DENIED", 403, { reason: decision.reason });
        throw new AppError("CONTENT_NOT_AVAILABLE", 403, { reason: decision.reason });
      }
      const asset = await resolveAsset(tx, movie, episode);

      // Stale lease recovery.
      const expired = await tx.query<PlaybackSessionRow>(
        "UPDATE playback_sessions SET status = 'EXPIRED', ended_at = $2, end_reason = 'LEASE_EXPIRED' WHERE user_id = $1 AND status = 'ACTIVE' AND lease_expires_at <= $2 RETURNING id",
        [input.userId, now],
      );
      for (const e of expired.rows) {
        await tx.query("INSERT INTO playback_events(playback_session_id, user_id, event_type, meta) VALUES ($1,$2,'LEASE_EXPIRED','{}'::jsonb)", [e.id, input.userId]);
      }

      const activeRes = await tx.query<PlaybackSessionRow>("SELECT * FROM playback_sessions WHERE user_id = $1 AND status = 'ACTIVE'", [input.userId]);
      const active = activeRes.rows[0] ?? null;
      const sameTarget = active && active.device_id === input.deviceId && active.movie_id === movie.id && (active.episode_id ?? null) === (episode?.id ?? null);
      let session: PlaybackSessionRow;
      let reused = false;
      let tookOver = false;

      if (active && sameTarget) {
        const upd = await tx.query<PlaybackSessionRow>(
          "UPDATE playback_sessions SET lease_expires_at = $2, last_heartbeat_at = $3, status = 'ACTIVE' WHERE id = $1 RETURNING *",
          [active.id, new Date(now.getTime() + LEASE_MS), now],
        );
        session = upd.rows[0];
        reused = true;
      } else {
        if (active && !input.takeover) {
          const dev = await tx.query<{ name: string }>("SELECT name FROM user_devices WHERE id = $1", [active.device_id]);
          const m = await tx.query<{ title: string }>("SELECT title FROM movies WHERE id = $1", [active.movie_id]);
          return {
            blocked: true as const,
            reason: "CONCURRENT_STREAM" as const,
            active: {
              deviceId: active.device_id,
              deviceName: dev.rows[0]?.name ?? "Өөр төхөөрөмж",
              movieId: active.movie_id,
              movieTitle: m.rows[0]?.title ?? "",
              episodeId: active.episode_id,
              startedAt: active.started_at,
              lastHeartbeatAt: active.last_heartbeat_at,
              leaseExpiresAt: active.lease_expires_at,
            },
          };
        }
        if (active && input.takeover) {
          await tx.query("UPDATE playback_sessions SET status = 'REVOKED', ended_at = $2, end_reason = 'TAKEOVER' WHERE id = $1", [active.id, now]);
          await tx.query("INSERT INTO playback_events(playback_session_id, user_id, event_type, meta) VALUES ($1,$2,'TAKEOVER_REVOKED',$3::jsonb)", [
            active.id, input.userId, JSON.stringify({ newDeviceId: input.deviceId }),
          ]);
          tookOver = true;
        }
        const leaseExpires = new Date(now.getTime() + LEASE_MS);
        const ins = await tx.query<PlaybackSessionRow>(
          `INSERT INTO playback_sessions(user_id, device_id, session_id, movie_id, episode_id, entitlement_id, status, lease_expires_at, started_at, last_heartbeat_at, ip_hash, user_agent)
           VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE',$7,$8,$8,$9,$10) RETURNING *`,
          [
            input.userId, input.deviceId, input.userSessionId ?? null, movie.id, episode?.id ?? null, decision.entitlementIds[0] ?? null,
            leaseExpires, now, input.ipHash ?? null, input.userAgent?.slice(0, 300) ?? null,
          ],
        );
        session = ins.rows[0];
      }

      if (!reused) {
        // Төлбөртэй контент үзэж эхэлснийг тухайн хандалтад үндэслэл болсон бүх идэвхтэй эрхэд бүртгэнэ (refund eligibility).
        if (decision.source === "movie" || decision.source === "premium") {
          for (const entId of decision.entitlementIds) {
            const ent = ents.find((e) => e.id === entId);
            if (!ent) continue;
            await tx.query(
              "INSERT INTO paid_playback_events(user_id, order_id, entitlement_id, movie_id, episode_id, playback_session_id) VALUES ($1,$2,$3,$4,$5,$6)",
              [input.userId, ent.order_id, ent.id, movie.id, episode?.id ?? null, session.id],
            );
          }
        }
        const episodeKey = episode?.id ?? "";
        await tx.query(
          `INSERT INTO watch_history(user_id, movie_id, episode_id, episode_key) VALUES ($1,$2,$3,$4)
           ON CONFLICT (user_id, movie_id, episode_key) DO UPDATE SET last_watched_at = now()`,
          [input.userId, movie.id, episode?.id ?? null, episodeKey],
        );
        await tx.query(
          "INSERT INTO playback_events(playback_session_id, user_id, event_type, meta) VALUES ($1,$2,'STARTED',$3::jsonb)",
          [session.id, input.userId, JSON.stringify({ movieId: movie.id, episodeId: episode?.id ?? null, source: decision.source })],
        );
      }

      const token = issuePlaybackToken(session);
      const payload = await buildPlaybackPayload(tx, session, asset, token);
      return {
        blocked: false as const,
        reused,
        tookOver,
        session,
        token,
        leaseExpiresAt: session.lease_expires_at,
        leaseSeconds: RUNTIME.PLAYBACK_LEASE_SECONDS,
        playback: payload,
        accessReason: decision.reason,
      };
    });

  try {
    return await attempt();
  } catch (err) {
    if (isUniqueViolation(err)) {
      // Зэрэг хоёр хүсэлт ирсэн үед нэг нь л ялна.
      throw new AppError("CONCURRENT_STREAM", 409);
    }
    throw err;
  }
}

export type HeartbeatResult =
  | { active: true; leaseExpiresAt: string; token: string; serverTime: string }
  | { active: false; reason: "LEASE_EXPIRED" | "REVOKED" | "ENDED" | "EXPIRED" | "ENTITLEMENT_REVOKED" | "NOT_FOUND" };

export async function heartbeatPlayback(db: Db, input: { userId: string; deviceId: string; playbackSessionId: string }): Promise<HeartbeatResult> {
  const now = new Date();
  return db.transaction(async (tx) => {
    const res = await tx.query<PlaybackSessionRow>("SELECT * FROM playback_sessions WHERE id = $1 AND user_id = $2 AND device_id = $3 FOR UPDATE", [
      input.playbackSessionId, input.userId, input.deviceId,
    ]);
    const session = res.rows[0];
    if (!session) return { active: false as const, reason: "NOT_FOUND" as const };
    if (session.status !== "ACTIVE") return { active: false as const, reason: session.status };

    if (new Date(session.lease_expires_at).getTime() <= now.getTime()) {
      await tx.query("UPDATE playback_sessions SET status = 'EXPIRED', ended_at = $2, end_reason = 'LEASE_EXPIRED' WHERE id = $1", [session.id, now]);
      return { active: false as const, reason: "LEASE_EXPIRED" as const };
    }

    // Эрх цуцлагдсан (refund, device revoke, expiry) эсэхийг heartbeat бүрд дахин шалгана.
    const mv = await tx.query<MovieRow>("SELECT * FROM movies WHERE id = $1", [session.movie_id]);
    const movie = mv.rows[0];
    const episode = session.episode_id
      ? (await tx.query<EpisodeRow>("SELECT * FROM episodes WHERE id = $1", [session.episode_id])).rows[0] ?? null
      : null;
    const ents = (await tx.query<EntitlementRow>("SELECT * FROM entitlements WHERE user_id = $1", [input.userId])).rows;
    const decision = movie ? decideAccess({ movie, episode, entitlements: ents, now }) : null;
    if (!decision?.canWatch) {
      await tx.query("UPDATE playback_sessions SET status = 'REVOKED', ended_at = $2, end_reason = 'ENTITLEMENT_REVOKED' WHERE id = $1", [session.id, now]);
      await tx.query("INSERT INTO playback_events(playback_session_id, user_id, event_type) VALUES ($1,$2,'REVOKED_ENTITLEMENT')", [session.id, input.userId]);
      return { active: false as const, reason: "ENTITLEMENT_REVOKED" as const };
    }

    const lease = new Date(now.getTime() + LEASE_MS);
    await tx.query("UPDATE playback_sessions SET lease_expires_at = $2, last_heartbeat_at = $3 WHERE id = $1", [session.id, lease, now]);
    return {
      active: true as const,
      leaseExpiresAt: lease.toISOString(),
      token: issuePlaybackToken(session),
      serverTime: now.toISOString(),
    };
  });
}

export async function endPlayback(
  db: Db,
  input: { userId: string; deviceId: string; playbackSessionId: string; reason?: "USER_STOP" | "PAGE_UNLOAD" | "ENDED" },
): Promise<{ ended: boolean }> {
  const res = await db.query(
    `UPDATE playback_sessions SET status = 'ENDED', ended_at = now(), end_reason = $4
     WHERE id = $1 AND user_id = $2 AND device_id = $3 AND status = 'ACTIVE' RETURNING id`,
    [input.playbackSessionId, input.userId, input.deviceId, input.reason ?? "USER_STOP"],
  );
  if (res.rows.length > 0) {
    await db.query("INSERT INTO playback_events(playback_session_id, user_id, event_type) VALUES ($1,$2,'ENDED')", [input.playbackSessionId, input.userId]);
  }
  return { ended: res.rows.length > 0 };
}

/** Хугацаа дууссан lease-үүдийг цэвэрлэнэ (cron/worker). */
export async function expireStalePlaybackSessions(db: Db, now: Date = new Date()): Promise<number> {
  const res = await db.query(
    "UPDATE playback_sessions SET status = 'EXPIRED', ended_at = $1, end_reason = 'LEASE_EXPIRED' WHERE status = 'ACTIVE' AND lease_expires_at <= $1",
    [now],
  );
  return res.rowCount;
}

export type ProgressInput = { movieId: string; episodeId?: string | null; positionSeconds: number; durationSeconds: number };

export async function saveProgress(db: Db, userId: string, input: ProgressInput): Promise<{ positionSeconds: number; durationSeconds: number; completionPercent: number; completed: boolean }> {
  const mv = await db.query("SELECT 1 FROM movies WHERE id = $1 AND deleted_at IS NULL", [input.movieId]);
  if (mv.rows.length === 0) throw new AppError("NOT_FOUND", 404);
  const duration = Math.max(0, Math.floor(Number(input.durationSeconds) || 0));
  const position = Math.max(0, Math.min(duration || Number.MAX_SAFE_INTEGER, Math.floor(Number(input.positionSeconds) || 0)));
  const percent = duration > 0 ? Math.min(100, Math.round((position / duration) * 10000) / 100) : 0;
  const completed = duration > 0 && position / duration >= 0.9;
  const episodeKey = input.episodeId ?? "";
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO watch_progress(user_id, movie_id, episode_id, episode_key, position_seconds, duration_seconds, completion_percent, completed, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (user_id, movie_id, episode_key) DO UPDATE SET
         episode_id = EXCLUDED.episode_id, position_seconds = EXCLUDED.position_seconds, duration_seconds = EXCLUDED.duration_seconds,
         completion_percent = EXCLUDED.completion_percent, completed = EXCLUDED.completed, updated_at = EXCLUDED.updated_at`,
      [userId, input.movieId, input.episodeId ?? null, episodeKey, position, duration, percent, completed, now],
    );
    await tx.query(
      `INSERT INTO watch_history(user_id, movie_id, episode_id, episode_key, completed, last_watched_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (user_id, movie_id, episode_key) DO UPDATE SET completed = EXCLUDED.completed, last_watched_at = EXCLUDED.last_watched_at`,
      [userId, input.movieId, input.episodeId ?? null, episodeKey, completed, now],
    );
  });
  return { positionSeconds: position, durationSeconds: duration, completionPercent: percent, completed };
}

export async function getProgress(db: Db, userId: string, movieId: string, episodeId?: string | null) {
  const res = await db.query<{ position_seconds: number; duration_seconds: number; completion_percent: string; completed: boolean; updated_at: string }>(
    "SELECT * FROM watch_progress WHERE user_id = $1 AND movie_id = $2 AND episode_key = $3",
    [userId, movieId, episodeId ?? ""],
  );
  const r = res.rows[0];
  if (!r) return null;
  return { positionSeconds: r.position_seconds, durationSeconds: r.duration_seconds, completionPercent: Number(r.completion_percent), completed: r.completed, updatedAt: r.updated_at };
}

export async function countActiveViewers(db: Db): Promise<number> {
  const res = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM playback_sessions WHERE status = 'ACTIVE' AND lease_expires_at > now()");
  return Number(res.rows[0]?.c ?? 0);
}
