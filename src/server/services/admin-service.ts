import type { Db } from "../db";
import { AppError } from "../errors";
import { isUniqueViolation } from "../db";
import { writeAudit, recordSecurityEvent } from "../audit";
import { createNotification } from "../notifications";
import { emailConfigured, smsConfigured, r2Configured, isProduction } from "../env";
import { storageUsage } from "../storage";
import { getBankSettings, getSiteSettings, getRewardSettings } from "../settings";
import { grantComplimentaryEntitlement } from "./entitlements-service";

export type Admin = { id: string; role: string };

export function iso(d: unknown): string | null {
  if (!d) return null;
  return d instanceof Date ? d.toISOString() : String(d);
}

// ───────────────────────── Dashboard & analytics ─────────────────────────
export async function getDashboardStats(db: Db) {
  const [users, newUsers, orders, pendingOrders, revenue, activeEnts, activeViewers, processingJobs, openTickets, pendingRefunds, pendingComments] = await Promise.all([
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM profiles WHERE role_code = 'USER' AND status <> 'DELETED'"),
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM profiles WHERE role_code = 'USER' AND created_at >= now() - interval '7 days'"),
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM orders"),
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM orders WHERE status IN ('SUBMITTED','UNDER_REVIEW')"),
    db.query<{ s: string | null }>("SELECT COALESCE(sum(total_mnt),0)::text AS s FROM orders WHERE status IN ('APPROVED','REFUND_REQUESTED','REFUND_APPROVED','REFUND_REJECTED')"),
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM entitlements WHERE revoked_at IS NULL AND starts_at <= now() AND expires_at > now()"),
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM playback_sessions WHERE status = 'ACTIVE' AND lease_expires_at > now()"),
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM processing_jobs WHERE state IN ('QUEUED','UPLOADING','VALIDATING','PROCESSING','PACKAGING','VERIFYING')"),
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM support_tickets WHERE status NOT IN ('CLOSED','RESOLVED')"),
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM refunds WHERE status = 'REQUESTED'"),
    db.query<{ c: string }>("SELECT count(*)::text AS c FROM comments WHERE status = 'VISIBLE' AND created_at >= now() - interval '7 days'"),
  ]);
  const n = (r: { rows: { c?: string }[] }) => Number(r.rows[0]?.c ?? 0);
  return {
    users: n(users), newUsers7d: n(newUsers), orders: n(orders), pendingOrders: n(pendingOrders),
    revenueMnt: Number(revenue.rows[0]?.s ?? 0), activeEntitlements: n(activeEnts), activeViewers: n(activeViewers),
    processingJobs: n(processingJobs), openTickets: n(openTickets), pendingRefunds: n(pendingRefunds), recentComments: n(pendingComments),
  };
}

export type Analytics = Awaited<ReturnType<typeof getAnalytics>>;
export async function getAnalytics(db: Db, days: number) {
  const d = Math.max(1, Math.min(365, Math.floor(days)));
  const series = async (sql: string) => (await db.query<{ day: string; c: string }>(sql, [d])).rows.map((r) => ({ day: String(r.day).slice(0, 10), count: Number(r.c) }));
  const revenueByDay = (await db.query<{ day: string; total: string }>(
    `SELECT to_char(date_trunc('day', COALESCE(approved_at, updated_at)), 'YYYY-MM-DD') AS day, COALESCE(sum(total_mnt),0)::text AS total
     FROM orders WHERE status IN ('APPROVED','REFUND_REQUESTED','REFUND_APPROVED','REFUND_REJECTED') AND COALESCE(approved_at, updated_at) >= now() - ($1::int * interval '1 day')
     GROUP BY 1 ORDER BY 1`,
    [d],
  )).rows.map((r) => ({ day: r.day, totalMnt: Number(r.total) }));
  const [newUsers, orders, views] = await Promise.all([
    series(`SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::text AS c FROM profiles WHERE created_at >= now() - ($1::int * interval '1 day') GROUP BY 1 ORDER BY 1`),
    series(`SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::text AS c FROM orders WHERE created_at >= now() - ($1::int * interval '1 day') GROUP BY 1 ORDER BY 1`),
    series(`SELECT to_char(date_trunc('day', started_at), 'YYYY-MM-DD') AS day, count(*)::text AS c FROM playback_sessions WHERE started_at >= now() - ($1::int * interval '1 day') GROUP BY 1 ORDER BY 1`),
  ]);
  const topMovies = (await db.query<{ id: string; title: string; views: string; revenue: string }>(
    `SELECT m.id, m.title,
       (SELECT count(*)::text FROM watch_history wh WHERE wh.movie_id = m.id) AS views,
       (SELECT COALESCE(sum(o.total_mnt),0)::text FROM orders o WHERE o.movie_id = m.id AND o.status NOT IN ('REJECTED','EXPIRED','CANCELLED','AWAITING_PAYMENT','SUBMITTED','UNDER_REVIEW')) AS revenue
     FROM movies m WHERE m.deleted_at IS NULL ORDER BY 2 DESC, 1 LIMIT 10`,
  )).rows;
  const funnel = (await db.query<{ status: string; c: string }>("SELECT status, count(*)::text AS c FROM orders GROUP BY status")).rows;
  const byType = (await db.query<{ type: string; c: string; total: string }>(
    "SELECT type, count(*)::text AS c, COALESCE(sum(total_mnt),0)::text AS total FROM orders WHERE status IN ('APPROVED','REFUND_REQUESTED','REFUND_APPROVED','REFUND_REJECTED') GROUP BY type",
  )).rows;
  return {
    days: d,
    revenueByDay,
    newUsersByDay: newUsers,
    ordersByDay: orders,
    playbackByDay: views,
    topMovies: topMovies.map((m) => ({ id: m.id, title: m.title, views: Number(m.views), revenueMnt: Number(m.revenue) })),
    orderFunnel: funnel.map((f) => ({ status: f.status, count: Number(f.c) })),
    revenueByType: byType.map((t) => ({ type: t.type, count: Number(t.c), totalMnt: Number(t.total) })),
  };
}

// ───────────────────────── Orders ─────────────────────────
export async function listAdminOrders(db: Db, opts: { status?: string; q?: string; limit: number; offset: number }) {
  const where: string[] = ["1=1"];
  const params: unknown[] = [];
  if (opts.status) {
    params.push(opts.status);
    where.push(`o.status = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q.replace(/[%_]/g, (c) => "\\" + c)}%`);
    where.push(`(o.order_number ILIKE $${params.length} ESCAPE '\\' OR o.transaction_code ILIKE $${params.length} ESCAPE '\\' OR COALESCE(p.email,'') ILIKE $${params.length} ESCAPE '\\' OR COALESCE(p.name,'') ILIKE $${params.length} ESCAPE '\\')`);
  }
  const whereSql = where.join(" AND ");
  const total = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM orders o JOIN profiles p ON p.id = o.user_id WHERE ${whereSql}`, params)).rows[0]?.c ?? 0);
  const rows = (await db.query(
    `SELECT o.*, p.email AS user_email, p.name AS user_name, m.title AS movie_title,
       (SELECT count(*)::int FROM payment_receipts r WHERE r.order_id = o.id) AS receipt_count
     FROM orders o JOIN profiles p ON p.id = o.user_id LEFT JOIN movies m ON m.id = o.movie_id
     WHERE ${whereSql} ORDER BY o.created_at DESC LIMIT ${opts.limit} OFFSET ${opts.offset}`,
    params,
  )).rows;
  return { items: rows, total };
}

export async function getAdminOrderDetail(db: Db, id: string) {
  const order = (await db.query(
    `SELECT o.*, p.email AS user_email, p.name AS user_name, p.phone AS user_phone, m.title AS movie_title
     FROM orders o JOIN profiles p ON p.id = o.user_id LEFT JOIN movies m ON m.id = o.movie_id WHERE o.id = $1`,
    [id],
  )).rows[0];
  if (!order) throw new AppError("ORDER_NOT_FOUND", 404);
  const [payments, receipts, reviews, refunds, entitlements, events] = await Promise.all([
    db.query("SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC", [id]),
    db.query("SELECT id, order_id, original_filename, mime, size_bytes, sha256, uploaded_at FROM payment_receipts WHERE order_id = $1", [id]),
    db.query("SELECT r.*, p.name AS reviewer_name FROM payment_reviews r LEFT JOIN profiles p ON p.id = r.reviewer_id WHERE r.order_id = $1 ORDER BY r.created_at DESC", [id]),
    db.query("SELECT * FROM refunds WHERE order_id = $1 ORDER BY requested_at DESC", [id]),
    db.query("SELECT * FROM entitlements WHERE order_id = $1", [id]),
    db.query("SELECT * FROM paid_playback_events WHERE order_id = $1 ORDER BY created_at ASC LIMIT 20", [id]),
  ]);
  return { order, payments: payments.rows, receipts: receipts.rows, reviews: reviews.rows, refunds: refunds.rows, entitlements: entitlements.rows, paidPlaybackEvents: events.rows };
}

export async function listAdminRefunds(db: Db, opts: { status?: string; limit: number; offset: number }) {
  const where = opts.status ? "WHERE r.status = $1" : "";
  const params = opts.status ? [opts.status] : [];
  const total = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM refunds r ${where}`, params)).rows[0]?.c ?? 0);
  const items = (await db.query(
    `SELECT r.*, o.order_number, o.total_mnt, o.status AS order_status, p.email AS user_email, p.name AS user_name
     FROM refunds r JOIN orders o ON o.id = r.order_id JOIN profiles p ON p.id = r.user_id
     ${where} ORDER BY r.requested_at DESC LIMIT ${opts.limit} OFFSET ${opts.offset}`,
    params,
  )).rows;
  return { items, total };
}

// ───────────────────────── Movies / catalog ─────────────────────────
export type MovieInput = {
  slug: string; title: string; original_title?: string | null; description: string; type: "MOVIE" | "SERIES";
  release_date?: string | null; production_year?: number | null; original_language?: string; age_rating?: string;
  duration_seconds?: number | null; poster_url?: string | null; backdrop_url?: string | null; trailer_url?: string | null;
  status: "DRAFT" | "PUBLISHED" | "HIDDEN" | "ARCHIVED"; access_type: "FREE" | "PAID"; price_mnt: number;
  premium_included?: boolean; is_coming_soon?: boolean; coming_soon_at?: string | null; is_featured?: boolean;
  hero_tagline?: string | null; intro_start_seconds?: number | null; intro_end_seconds?: number | null;
  genreIds?: string[]; tagIds?: string[];
};

async function assertLicenseApproved(db: Db, movieId: string): Promise<void> {
  const r = await db.query<{ license_status: string; approved_at: string | null }>("SELECT license_status, approved_at FROM content_rights WHERE movie_id = $1", [movieId]);
  const row = r.rows[0];
  if (!row || !["OWNED_ORIGINAL", "LICENSED", "TEST_ONLY"].includes(row.license_status) || !row.approved_at) {
    throw new AppError("RIGHTS_NOT_APPROVED", 409);
  }
}

export async function createMovie(db: Db, admin: Admin, input: MovieInput, correlationId?: string | null) {
  const now = new Date();
  const publish = input.status === "PUBLISHED";
  try {
    return await db.transaction(async (tx) => {
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO movies(slug, title, original_title, description, type, release_date, production_year, original_language, age_rating,
            duration_seconds, poster_url, backdrop_url, trailer_url, status, access_type, price_mnt, premium_included, is_coming_soon,
            coming_soon_at, is_featured, hero_tagline, intro_start_seconds, intro_end_seconds, created_by, published_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'DRAFT',$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,NULL)
         RETURNING id`,
        [
          input.slug, input.title, input.original_title ?? null, input.description, input.type, input.release_date ?? null, input.production_year ?? null,
          input.original_language ?? "mn", input.age_rating ?? "0+", input.duration_seconds ?? null, input.poster_url ?? null, input.backdrop_url ?? null,
          input.trailer_url ?? null, input.access_type, input.price_mnt, input.premium_included ?? true, input.is_coming_soon ?? false,
          input.coming_soon_at ?? null, input.is_featured ?? false, input.hero_tagline ?? null, input.intro_start_seconds ?? null, input.intro_end_seconds ?? null, admin.id,
        ],
      );
      const id = ins.rows[0].id;
      await setMovieTaxonomy(tx, id, input.genreIds, input.tagIds);
      if (publish) {
        await assertLicenseApproved(tx, id);
        await tx.query("UPDATE movies SET status = 'PUBLISHED', published_at = $2, updated_at = $2 WHERE id = $1", [id, now]);
      }
      await writeAudit(tx, { actorId: admin.id, actorRole: admin.role, action: "MOVIE_CREATED", entityType: "movie", entityId: id, summary: `Кино үүсгэв: ${input.title}`, after: { title: input.title, status: publish ? "PUBLISHED" : "DRAFT" }, correlationId: correlationId ?? null });
      return (await tx.query("SELECT * FROM movies WHERE id = $1", [id])).rows[0];
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("SLUG_TAKEN", 409);
    throw err;
  }
}

async function setMovieTaxonomy(tx: Db, movieId: string, genreIds?: string[], tagIds?: string[]): Promise<void> {
  if (genreIds) {
    await tx.query("DELETE FROM movie_genres WHERE movie_id = $1", [movieId]);
    for (const gid of Array.from(new Set(genreIds)).slice(0, 20)) {
      await tx.query("INSERT INTO movie_genres(movie_id, genre_id) SELECT $1, id FROM genres WHERE id::text = $2 ON CONFLICT DO NOTHING", [movieId, gid]);
    }
  }
  if (tagIds) {
    await tx.query("DELETE FROM content_tags WHERE movie_id = $1", [movieId]);
    for (const tid of Array.from(new Set(tagIds)).slice(0, 30)) {
      await tx.query("INSERT INTO content_tags(movie_id, tag_id) SELECT $1, id FROM tags WHERE id::text = $2 ON CONFLICT DO NOTHING", [movieId, tid]);
    }
  }
}

export async function updateMovie(db: Db, admin: Admin, id: string, input: Partial<MovieInput>, correlationId?: string | null) {
  const now = new Date();
  try {
    return await db.transaction(async (tx) => {
      const cur = (await tx.query<Record<string, any>>("SELECT * FROM movies WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [id])).rows[0];
      if (!cur) throw new AppError("MOVIE_NOT_FOUND", 404);
      if (input.status === "PUBLISHED" && cur.status !== "PUBLISHED") {
        await assertLicenseApproved(tx, id);
        const yt = input.type ?? cur.type;
        if (yt === "SERIES") {
          const pubEps = await tx.query<{ c: string }>("SELECT count(*)::text AS c FROM episodes WHERE movie_id = $1 AND status = 'PUBLISHED'", [id]);
          if (Number(pubEps.rows[0]?.c ?? 0) === 0) throw new AppError("CONTENT_NOT_AVAILABLE", 409, { reason: "series_requires_published_episode" });
        }
      }
      const fields: [string, unknown][] = [];
      const map: Record<string, string> = {
        slug: "slug", title: "title", original_title: "original_title", description: "description", type: "type", release_date: "release_date",
        production_year: "production_year", original_language: "original_language", age_rating: "age_rating", duration_seconds: "duration_seconds",
        poster_url: "poster_url", backdrop_url: "backdrop_url", trailer_url: "trailer_url", status: "status", access_type: "access_type",
        price_mnt: "price_mnt", premium_included: "premium_included", is_coming_soon: "is_coming_soon", coming_soon_at: "coming_soon_at",
        is_featured: "is_featured", hero_tagline: "hero_tagline", intro_start_seconds: "intro_start_seconds", intro_end_seconds: "intro_end_seconds",
      };
      for (const [k, col] of Object.entries(map)) {
        if (k in input && (input as Record<string, unknown>)[k] !== undefined) fields.push([col, (input as Record<string, unknown>)[k]]);
      }
      if (input.status === "PUBLISHED" && !cur.published_at) fields.push(["published_at", now]);
      if (fields.length > 0) {
        const sets = fields.map(([col], i) => `${col} = $${i + 2}`).join(", ");
        await tx.query(`UPDATE movies SET ${sets}, updated_at = $${fields.length + 2} WHERE id = $1`, [id, ...fields.map(([, v]) => v), now]);
      }
      await setMovieTaxonomy(tx, id, input.genreIds, input.tagIds);
      await writeAudit(tx, {
        actorId: admin.id, actorRole: admin.role, action: "MOVIE_UPDATED", entityType: "movie", entityId: id, summary: `Кино засав: ${input.title ?? cur.title}`,
        before: { title: cur.title, status: cur.status, access_type: cur.access_type, price_mnt: cur.price_mnt },
        after: Object.fromEntries(Object.entries(input).filter(([k]) => k !== "description" && k !== "genreIds" && k !== "tagIds")),
        correlationId: correlationId ?? null,
      });
      return (await tx.query("SELECT * FROM movies WHERE id = $1", [id])).rows[0];
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("SLUG_TAKEN", 409);
    throw err;
  }
}

export async function archiveMovie(db: Db, admin: Admin, id: string, correlationId?: string | null) {
  const now = new Date();
  const res = await db.query("UPDATE movies SET deleted_at = $2, status = 'ARCHIVED', is_featured = false, updated_at = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id, title", [id, now]);
  if (res.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "MOVIE_ARCHIVED", entityType: "movie", entityId: id, summary: "Кино архивласан (soft delete)", correlationId: correlationId ?? null });
  return res.rows[0];
}

export type RightsInput = {
  rights_owner: string; license_status: "OWNED_ORIGINAL" | "LICENSED" | "TEST_ONLY" | "UNVERIFIED"; source: string;
  commercial_use_permitted: boolean; territory: string; license_expires_at?: string | null; evidence_ref?: string | null;
  ai_generated_disclosure: string; approve: boolean;
};

export async function upsertRights(db: Db, admin: Admin, movieId: string, input: RightsInput, correlationId?: string | null) {
  const mv = await db.query("SELECT id FROM movies WHERE id = $1", [movieId]);
  if (mv.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
  const now = new Date();
  const approvedBy = input.approve && input.license_status !== "UNVERIFIED" ? admin.id : null;
  const approvedAt = input.approve && input.license_status !== "UNVERIFIED" ? now : null;
  const res = await db.query(
    `INSERT INTO content_rights(movie_id, rights_owner, license_status, source, commercial_use_permitted, territory, license_expires_at, evidence_ref, ai_generated_disclosure, approved_by, approved_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (movie_id) DO UPDATE SET rights_owner = EXCLUDED.rights_owner, license_status = EXCLUDED.license_status, source = EXCLUDED.source,
       commercial_use_permitted = EXCLUDED.commercial_use_permitted, territory = EXCLUDED.territory, license_expires_at = EXCLUDED.license_expires_at,
       evidence_ref = EXCLUDED.evidence_ref, ai_generated_disclosure = EXCLUDED.ai_generated_disclosure, approved_by = EXCLUDED.approved_by,
       approved_at = EXCLUDED.approved_at, updated_at = now()
     RETURNING *`,
    [movieId, input.rights_owner, input.license_status, input.source, input.commercial_use_permitted, input.territory, input.license_expires_at ?? null, input.evidence_ref ?? null, input.ai_generated_disclosure, approvedBy, approvedAt],
  );
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "RIGHTS_UPDATED", entityType: "movie", entityId: movieId, summary: `Эрхийн мэдээлэл шинэчлэв (${input.license_status})`, after: { license_status: input.license_status, approved: Boolean(approvedAt) }, correlationId: correlationId ?? null });
  return res.rows[0];
}

export async function listAdminMovies(db: Db, opts: { q?: string; status?: string; limit: number; offset: number }) {
  const where: string[] = ["m.deleted_at IS NULL"];
  const params: unknown[] = [];
  if (opts.q) {
    params.push(`%${opts.q.replace(/[%_]/g, (c) => "\\" + c)}%`);
    where.push(`(m.title ILIKE $${params.length} ESCAPE '\\' OR m.slug ILIKE $${params.length} ESCAPE '\\')`);
  }
  if (opts.status) {
    params.push(opts.status);
    where.push(`m.status = $${params.length}`);
  }
  const w = where.join(" AND ");
  const total = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM movies m WHERE ${w}`, params)).rows[0]?.c ?? 0);
  const items = (await db.query(
    `SELECT m.*, cr.license_status, cr.approved_at AS rights_approved_at,
       (SELECT count(*)::int FROM episodes e WHERE e.movie_id = m.id) AS episode_count,
       (SELECT count(*)::int FROM video_assets a WHERE a.movie_id = m.id AND a.status = 'READY') AS ready_assets
     FROM movies m LEFT JOIN content_rights cr ON cr.movie_id = m.id
     WHERE ${w} ORDER BY m.updated_at DESC LIMIT ${opts.limit} OFFSET ${opts.offset}`,
    params,
  )).rows;
  return { items, total };
}

export async function getAdminMovie(db: Db, id: string) {
  const movie = (await db.query("SELECT * FROM movies WHERE id = $1", [id])).rows[0];
  if (!movie) throw new AppError("MOVIE_NOT_FOUND", 404);
  const [genres, tags, allGenres, allTags, seasons, episodes, rights, assets, jobs] = await Promise.all([
    db.query<{ id: string }>("SELECT genre_id AS id FROM movie_genres WHERE movie_id = $1", [id]),
    db.query<{ id: string }>("SELECT tag_id AS id FROM content_tags WHERE movie_id = $1", [id]),
    db.query("SELECT id, slug, name FROM genres ORDER BY sort_order, name"),
    db.query("SELECT id, slug, name FROM tags ORDER BY name"),
    db.query("SELECT * FROM seasons WHERE movie_id = $1 ORDER BY season_number", [id]),
    db.query("SELECT e.*, s.season_number FROM episodes e JOIN seasons s ON s.id = e.season_id WHERE e.movie_id = $1 ORDER BY s.season_number, e.episode_number", [id]),
    db.query("SELECT * FROM content_rights WHERE movie_id = $1", [id]),
    db.query("SELECT * FROM video_assets WHERE movie_id = $1 ORDER BY created_at DESC", [id]),
    db.query("SELECT id, movie_id, episode_id, kind, state, progress, error, source_filename, result_asset_id, created_at, finished_at FROM processing_jobs WHERE movie_id = $1 ORDER BY created_at DESC LIMIT 30", [id]),
  ]);
  return {
    movie, genres: genres.rows.map((g) => g.id), tags: tags.rows.map((t) => t.id), allGenres: allGenres.rows, allTags: allTags.rows,
    seasons: seasons.rows, episodes: episodes.rows, rights: rights.rows[0] ?? null, assets: assets.rows, jobs: jobs.rows,
  };
}

export type EpisodeInput = {
  seasonNumber: number; episodeNumber: number; title: string; description?: string; duration_seconds?: number | null;
  is_free?: boolean; intro_start_seconds?: number | null; intro_end_seconds?: number | null; status?: "DRAFT" | "PUBLISHED" | "HIDDEN";
};

export async function upsertEpisode(db: Db, admin: Admin, movieId: string, input: EpisodeInput, episodeId?: string, correlationId?: string | null) {
  return db.transaction(async (tx) => {
    const mv = await tx.query<{ id: string; type: string; title: string }>("SELECT id, type, title FROM movies WHERE id = $1 AND deleted_at IS NULL", [movieId]);
    if (mv.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
    if (mv.rows[0].type !== "SERIES") throw new AppError("VALIDATION_ERROR", 400, { reason: "episodes_only_for_series" });
    let season = (await tx.query<{ id: string }>("SELECT id FROM seasons WHERE movie_id = $1 AND season_number = $2", [movieId, input.seasonNumber])).rows[0];
    if (!season) {
      season = (await tx.query<{ id: string }>("INSERT INTO seasons(movie_id, season_number, title) VALUES ($1,$2,$3) RETURNING id", [movieId, input.seasonNumber, `${input.seasonNumber}-р улирал`])).rows[0];
    }
    let id: string;
    if (episodeId) {
      const upd = await tx.query<{ id: string }>(
        `UPDATE episodes SET season_id = $2, episode_number = $3, title = $4, description = $5, duration_seconds = $6, is_free = $7,
           intro_start_seconds = $8, intro_end_seconds = $9, status = $10, updated_at = now() WHERE id = $1 AND movie_id = $11 RETURNING id`,
        [episodeId, season.id, input.episodeNumber, input.title, input.description ?? "", input.duration_seconds ?? null, input.is_free ?? false,
         input.intro_start_seconds ?? null, input.intro_end_seconds ?? null, input.status ?? "DRAFT", movieId],
      );
      if (upd.rows.length === 0) throw new AppError("NOT_FOUND", 404);
      id = upd.rows[0].id;
    } else {
      try {
        const ins = await tx.query<{ id: string }>(
          `INSERT INTO episodes(movie_id, season_id, episode_number, title, description, duration_seconds, is_free, intro_start_seconds, intro_end_seconds, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [movieId, season.id, input.episodeNumber, input.title, input.description ?? "", input.duration_seconds ?? null, input.is_free ?? false,
           input.intro_start_seconds ?? null, input.intro_end_seconds ?? null, input.status ?? "DRAFT"],
        );
        id = ins.rows[0].id;
      } catch (err) {
        if (isUniqueViolation(err)) throw new AppError("CONFLICT", 409, { reason: "episode_number_taken" });
        throw err;
      }
    }
    if ((input.status ?? "DRAFT") === "PUBLISHED") {
      const cr = await tx.query<{ license_status: string; approved_at: string | null }>("SELECT license_status, approved_at FROM content_rights WHERE movie_id = $1", [movieId]);
      if (!cr.rows[0]?.approved_at) throw new AppError("RIGHTS_NOT_APPROVED", 409);
    }
    await writeAudit(tx, { actorId: admin.id, actorRole: admin.role, action: episodeId ? "EPISODE_UPDATED" : "EPISODE_CREATED", entityType: "episode", entityId: id, summary: `Анги: ${input.title}`, correlationId: correlationId ?? null });
    return (await tx.query("SELECT * FROM episodes WHERE id = $1", [id])).rows[0];
  });
}

export async function deleteEpisode(db: Db, admin: Admin, episodeId: string, correlationId?: string | null) {
  const res = await db.query<{ id: string; video_asset_id: string | null }>("SELECT id, video_asset_id FROM episodes WHERE id = $1", [episodeId]);
  if (res.rows.length === 0) throw new AppError("NOT_FOUND", 404);
  if (res.rows[0].video_asset_id) throw new AppError("CONFLICT", 409, { reason: "episode_has_video_asset" });
  await db.query("DELETE FROM episodes WHERE id = $1", [episodeId]);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "EPISODE_DELETED", entityType: "episode", entityId: episodeId, summary: "Анги устгав", correlationId: correlationId ?? null });
  return { deleted: true };
}

// ───────────────────────── Genres & tags ─────────────────────────
export async function upsertGenre(db: Db, admin: Admin, input: { slug: string; name: string; description?: string | null; sort_order?: number }, id?: string, correlationId?: string | null) {
  try {
    if (id) {
      const r = await db.query("UPDATE genres SET slug = $2, name = $3, description = $4, sort_order = COALESCE($5, sort_order) WHERE id = $1 RETURNING *", [id, input.slug, input.name, input.description ?? null, input.sort_order ?? null]);
      if (r.rows.length === 0) throw new AppError("NOT_FOUND", 404);
      await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "GENRE_UPDATED", entityType: "genre", entityId: id, summary: input.name, correlationId: correlationId ?? null });
      return r.rows[0];
    }
    const r = await db.query("INSERT INTO genres(slug, name, description, sort_order) VALUES ($1,$2,$3,COALESCE($4,0)) RETURNING *", [input.slug, input.name, input.description ?? null, input.sort_order ?? null]);
    await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "GENRE_CREATED", entityType: "genre", entityId: r.rows[0].id, summary: input.name, correlationId: correlationId ?? null });
    return r.rows[0];
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("SLUG_TAKEN", 409);
    throw err;
  }
}

export async function deleteGenre(db: Db, admin: Admin, id: string) {
  const used = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM movie_genres WHERE genre_id = $1", [id]);
  if (Number(used.rows[0]?.c ?? 0) > 0) throw new AppError("CONFLICT", 409, { reason: "genre_in_use" });
  await db.query("DELETE FROM genres WHERE id = $1", [id]);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "GENRE_DELETED", entityType: "genre", entityId: id });
  return { deleted: true };
}

export async function createTag(db: Db, admin: Admin, input: { slug: string; name: string }) {
  try {
    const r = await db.query("INSERT INTO tags(slug, name) VALUES ($1,$2) RETURNING *", [input.slug, input.name]);
    await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "TAG_CREATED", entityType: "tag", entityId: r.rows[0].id, summary: input.name });
    return r.rows[0];
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("SLUG_TAKEN", 409);
    throw err;
  }
}

// ───────────────────────── Media pipeline ─────────────────────────
const VIDEO_EXT: Record<string, string> = { ".mp4": "video/mp4", ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".webm": "video/webm" };

/** Файлын эхний байтуудаас видео container (MP4/MOV ftyp, MKV/WebM EBML) эсэхийг шалгана. */
export function looksLikeVideoContainer(head: Buffer, ext: string): boolean {
  if (head.length < 12) return false;
  const box = head.subarray(4, 8).toString("ascii");
  if ((ext === ".mp4" || ext === ".mov") && box === "ftyp") return true;
  if ((ext === ".mkv" || ext === ".webm") && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true;
  return false;
}

export async function createMediaJob(db: Db, admin: Admin, input: { movieId: string; episodeId?: string | null; originalFilename: string; sizeBytes: number; checksum: string; sourceKey: string }): Promise<{ id: string }> {
  const movie = await db.query<{ id: string; type: string }>("SELECT id, type FROM movies WHERE id = $1 AND deleted_at IS NULL", [input.movieId]);
  if (movie.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
  if (input.episodeId) {
    const ep = await db.query("SELECT id FROM episodes WHERE id = $1 AND movie_id = $2", [input.episodeId, input.movieId]);
    if (ep.rows.length === 0) throw new AppError("NOT_FOUND", 404);
  }
  const ins = await db.query<{ id: string }>(
    `INSERT INTO processing_jobs(movie_id, episode_id, kind, state, source_key, source_filename, source_checksum, created_by)
     VALUES ($1,$2,'TRANSCODE','QUEUED',$3,$4,$5,$6) RETURNING id`,
    [input.movieId, input.episodeId ?? null, input.sourceKey, input.originalFilename.slice(0, 200), input.checksum, admin.id],
  );
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "MEDIA_UPLOADED", entityType: "processing_job", entityId: ins.rows[0].id, summary: `Видео байршуулав: ${input.originalFilename}`, after: { sizeBytes: input.sizeBytes, movieId: input.movieId } });
  return ins.rows[0];
}

export function videoExtFor(filename: string): string | null {
  const m = /\.([a-zA-Z0-9]{1,5})$/.exec(filename.trim());
  if (!m) return null;
  const ext = `.${m[1].toLowerCase()}`;
  return VIDEO_EXT[ext] ? ext : null;
}

export async function listMediaJobs(db: Db) {
  return (await db.query(
    `SELECT j.id, j.movie_id, j.episode_id, j.kind, j.state, j.progress, j.error, j.source_filename, j.attempts, j.created_at, j.started_at, j.finished_at,
            m.title AS movie_title, e.title AS episode_title, p.name AS created_by_name
     FROM processing_jobs j LEFT JOIN movies m ON m.id = j.movie_id LEFT JOIN episodes e ON e.id = j.episode_id LEFT JOIN profiles p ON p.id = j.created_by
     ORDER BY j.created_at DESC LIMIT 100`,
  )).rows;
}

export async function retryMediaJob(db: Db, admin: Admin, id: string) {
  const r = await db.query<{ state: string }>("SELECT state FROM processing_jobs WHERE id = $1", [id]);
  if (r.rows.length === 0) throw new AppError("NOT_FOUND", 404);
  if (!["FAILED", "CANCELLED"].includes(r.rows[0].state)) throw new AppError("CONFLICT", 409, { reason: "job_not_failed" });
  await db.query("UPDATE processing_jobs SET state = 'QUEUED', progress = 0, error = NULL, logs = '[]'::jsonb, started_at = NULL, finished_at = NULL WHERE id = $1", [id]);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "MEDIA_JOB_RETRIED", entityType: "processing_job", entityId: id, summary: "Боловсруулалтын ажлыг дахин дараалалд оруулав" });
  return { queued: true };
}

export async function cancelMediaJob(db: Db, admin: Admin, id: string) {
  const r = await db.query<{ state: string }>("SELECT state FROM processing_jobs WHERE id = $1", [id]);
  if (r.rows.length === 0) throw new AppError("NOT_FOUND", 404);
  if (r.rows[0].state !== "QUEUED") throw new AppError("CONFLICT", 409, { reason: "only_queued_jobs_can_be_cancelled" });
  await db.query("UPDATE processing_jobs SET state = 'CANCELLED', finished_at = now() WHERE id = $1", [id]);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "MEDIA_JOB_CANCELLED", entityType: "processing_job", entityId: id, summary: "Дараалалд байсан ажлыг цуцалсан" });
  return { cancelled: true };
}

// ───────────────────────── Users & devices ─────────────────────────
export async function listAdminUsers(db: Db, opts: { q?: string; role?: string; status?: string; limit: number; offset: number }) {
  const where: string[] = ["1=1"];
  const params: unknown[] = [];
  if (opts.q) {
    params.push(`%${opts.q.replace(/[%_]/g, (c) => "\\" + c)}%`);
    where.push(`(COALESCE(p.email,'') ILIKE $${params.length} ESCAPE '\\' OR COALESCE(p.name,'') ILIKE $${params.length} ESCAPE '\\' OR COALESCE(p.phone,'') ILIKE $${params.length} ESCAPE '\\')`);
  }
  if (opts.role) { params.push(opts.role); where.push(`p.role_code = $${params.length}`); }
  if (opts.status) { params.push(opts.status); where.push(`p.status = $${params.length}`); }
  const w = where.join(" AND ");
  const total = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM profiles p WHERE ${w}`, params)).rows[0]?.c ?? 0);
  const items = (await db.query(
    `SELECT p.id, p.name, p.email, p.phone, p.role_code, p.status, p.email_verified_at, p.totp_enabled_at, p.last_login_at, p.created_at, p.deletion_requested_at,
       (SELECT count(*)::int FROM user_devices d WHERE d.user_id = p.id AND d.revoked_at IS NULL) AS active_devices,
       (SELECT count(*)::int FROM entitlements e WHERE e.user_id = p.id AND e.revoked_at IS NULL AND e.expires_at > now()) AS active_entitlements
     FROM profiles p WHERE ${w} ORDER BY p.created_at DESC LIMIT ${opts.limit} OFFSET ${opts.offset}`,
    params,
  )).rows;
  return { items, total };
}

export async function getAdminUser(db: Db, id: string) {
  const user = (await db.query(
    `SELECT p.id, p.name, p.email, p.phone, p.role_code, p.status, p.email_verified_at, p.phone_verified_at, p.totp_enabled_at, p.referral_code, p.referred_by,
            p.deletion_requested_at, p.last_login_at, p.created_at, p.updated_at, p.avatar_url
     FROM profiles p WHERE p.id = $1`,
    [id],
  )).rows[0];
  if (!user) throw new AppError("USER_NOT_FOUND", 404);
  const [devices, sessions, entitlements, orders, notes] = await Promise.all([
    db.query("SELECT id, name, browser, os, device_type, first_seen_at, last_active_at, revoked_at, created_at FROM user_devices WHERE user_id = $1 ORDER BY created_at DESC", [id]),
    db.query("SELECT id, device_id, ip_hash, user_agent, created_at, last_seen_at, expires_at, revoked_at FROM user_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30", [id]),
    db.query("SELECT * FROM entitlements WHERE user_id = $1 ORDER BY expires_at DESC", [id]),
    db.query("SELECT id, order_number, type, status, total_mnt, transaction_code, created_at, approved_at FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30", [id]),
    db.query("SELECT id, action, summary, reason, created_at FROM audit_logs WHERE actor_id = $1 ORDER BY created_at DESC LIMIT 20", [id]),
  ]);
  return { user, devices: devices.rows, sessions: sessions.rows, entitlements: entitlements.rows, orders: orders.rows, staffActions: notes.rows };
}

export async function updateAdminUser(db: Db, admin: Admin, id: string, input: { status?: "ACTIVE" | "BLOCKED"; role?: string; name?: string }, correlationId?: string | null) {
  const target = (await db.query<{ id: string; role_code: string; status: string; name: string }>("SELECT id, role_code, status, name FROM profiles WHERE id = $1", [id])).rows[0];
  if (!target) throw new AppError("USER_NOT_FOUND", 404);
  if (target.id === admin.id && (input.status === "BLOCKED" || (input.role && input.role !== target.role_code))) throw new AppError("FORBIDDEN", 403, { reason: "cannot_change_own_role_or_status" });
  if (target.role_code === "SUPER_ADMIN" && (input.role && input.role !== "SUPER_ADMIN" || input.status === "BLOCKED")) {
    const c = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM profiles WHERE role_code = 'SUPER_ADMIN' AND status = 'ACTIVE'");
    if (Number(c.rows[0]?.c ?? 0) <= 1) throw new AppError("LAST_SUPER_ADMIN", 409);
  }
  await db.query(
    "UPDATE profiles SET status = COALESCE($2, status), role_code = COALESCE($3, role_code), name = COALESCE($4, name), updated_at = now() WHERE id = $1",
    [id, input.status ?? null, input.role ?? null, input.name ?? null],
  );
  if (input.status === "BLOCKED") {
    await db.query("UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [id]);
    await recordSecurityEvent(db, { userId: id, eventType: "ACCOUNT_BLOCKED_BY_ADMIN", severity: "MEDIUM", meta: { adminId: admin.id } });
  }
  await writeAudit(db, {
    actorId: admin.id, actorRole: admin.role, action: "USER_UPDATED", entityType: "user", entityId: id, summary: `Хэрэглэгч шинэчлэв: ${target.name}`,
    before: { role: target.role_code, status: target.status }, after: input, correlationId: correlationId ?? null,
  });
  return getAdminUser(db, id);
}

export async function adminGrantEntitlement(db: Db, admin: Admin, userId: string, input: { type: "SINGLE_MOVIE" | "PREMIUM"; movieId?: string | null; durationDays: number; reason: string }, correlationId?: string | null) {
  if (input.type === "SINGLE_MOVIE" && !input.movieId) throw new AppError("VALIDATION_ERROR", 400, { field: "movieId" });
  if (!Number.isInteger(input.durationDays) || input.durationDays < 1 || input.durationDays > 365) throw new AppError("VALIDATION_ERROR", 400, { field: "durationDays" });
  if (input.reason.trim().length < 3) throw new AppError("REASON_REQUIRED", 400);
  const u = await db.query("SELECT id FROM profiles WHERE id = $1 AND status = 'ACTIVE'", [userId]);
  if (u.rows.length === 0) throw new AppError("USER_NOT_FOUND", 404);
  return db.transaction(async (tx) => {
    const { order, entitlement } = await grantComplimentaryEntitlement(tx, {
      userId, type: input.type, movieId: input.movieId ?? null, durationDays: input.durationDays, source: "ADMIN_GRANT", actorId: admin.id, note: input.reason.trim(),
    });
    await createNotification(tx, userId, {
      type: "SYSTEM", title: "Үзэх эрх нэмэгдлээ",
      body: `${input.type === "PREMIUM" ? "PREMIUM" : "Киноны"} эрх ${input.durationDays} хоногийн хугацаатай идэвхжлээ. Шалтгаан: ${input.reason.trim()}`,
      link: "/account/subscription",
    });
    await writeAudit(tx, {
      actorId: admin.id, actorRole: admin.role, action: "ENTITLEMENT_GRANTED", entityType: "entitlement", entityId: entitlement.id,
      summary: `Гараар эрх олголоо (${input.durationDays} хоног)`, reason: input.reason.trim(),
      after: { userId, type: input.type, movieId: input.movieId ?? null, durationDays: input.durationDays, orderId: order.id, expiresAt: entitlement.expires_at },
      correlationId: correlationId ?? null,
    });
    return { order, entitlement };
  });
}

export async function adminRevokeDevice(db: Db, admin: Admin, userId: string, deviceId: string, correlationId?: string | null) {
  const r = await db.query<{ id: string; name: string }>("SELECT id, name FROM user_devices WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", [deviceId, userId]);
  if (r.rows.length === 0) throw new AppError("DEVICE_NOT_FOUND", 404);
  await db.query("UPDATE user_devices SET revoked_at = now() WHERE id = $1", [deviceId]);
  await db.query("UPDATE user_sessions SET revoked_at = now() WHERE device_id = $1 AND revoked_at IS NULL", [deviceId]);
  await db.query("UPDATE playback_sessions SET status = 'REVOKED', ended_at = now(), end_reason = 'DEVICE_REVOKED' WHERE device_id = $1 AND status = 'ACTIVE'", [deviceId]);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "DEVICE_REVOKED_BY_ADMIN", entityType: "device", entityId: deviceId, summary: `Төхөөрөмж цуцалсан: ${r.rows[0].name}`, after: { userId }, correlationId: correlationId ?? null });
  return { revoked: true };
}

export async function adminRevokeUserSessions(db: Db, admin: Admin, userId: string) {
  await db.query("UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
  await db.query("UPDATE playback_sessions SET status = 'REVOKED', ended_at = now(), end_reason = 'ADMIN_LOGOUT_ALL' WHERE user_id = $1 AND status = 'ACTIVE'", [userId]);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "USER_SESSIONS_REVOKED", entityType: "user", entityId: userId, summary: "Бүх session цуцалсан" });
  return { revoked: true };
}

// ───────────────────────── Plans & coupons ─────────────────────────
export async function listAdminPlans(db: Db) {
  const plans = (await db.query("SELECT * FROM plans ORDER BY sort_order, code")).rows;
  const prices = (await db.query("SELECT * FROM plan_prices ORDER BY created_at DESC")).rows;
  return plans.map((p: Record<string, any>) => ({ ...p, prices: prices.filter((pr: Record<string, any>) => pr.plan_id === p.id) }));
}

export async function updatePlanPricing(db: Db, admin: Admin, code: string, input: { price_mnt: number; duration_days: number; is_active?: boolean; is_visible?: boolean; description?: string; name?: string }, correlationId?: string | null) {
  if (!["SINGLE_MOVIE", "PREMIUM"].includes(code)) throw new AppError("PLAN_NOT_AVAILABLE", 400);
  if (!Number.isInteger(input.price_mnt) || input.price_mnt < 0 || input.price_mnt > 10_000_000) throw new AppError("VALIDATION_ERROR", 400, { field: "price_mnt" });
  if (!Number.isInteger(input.duration_days) || input.duration_days < 1 || input.duration_days > 365) throw new AppError("VALIDATION_ERROR", 400, { field: "duration_days" });
  return db.transaction(async (tx) => {
    const plan = (await tx.query<Record<string, any>>("SELECT * FROM plans WHERE code = $1 FOR UPDATE", [code])).rows[0];
    if (!plan) throw new AppError("PLAN_NOT_AVAILABLE", 404);
    const cur = (await tx.query<Record<string, any>>("SELECT * FROM plan_prices WHERE plan_id = $1 AND is_active = true ORDER BY created_at DESC LIMIT 1", [plan.id])).rows[0];
    if (input.is_active === false) {
      const cnt = await tx.query<{ c: string }>("SELECT count(*)::text AS c FROM plans WHERE code IN ('SINGLE_MOVIE','PREMIUM') AND is_active = true");
      if (Number(cnt.rows[0]?.c ?? 0) <= 1) throw new AppError("CONFLICT", 409, { reason: "at_least_one_plan_must_remain_active" });
    }
    await tx.query("UPDATE plans SET name = COALESCE($2, name), description = COALESCE($3, description), is_active = COALESCE($4, is_active), is_visible = COALESCE($5, is_visible), updated_at = now() WHERE id = $1", [
      plan.id, input.name ?? null, input.description ?? null, input.is_active ?? null, input.is_visible ?? null,
    ]);
    if (!cur || Number(cur.price_mnt) !== input.price_mnt || Number(cur.duration_days) !== input.duration_days) {
      await tx.query("UPDATE plan_prices SET is_active = false WHERE plan_id = $1 AND is_active = true", [plan.id]);
      await tx.query("INSERT INTO plan_prices(plan_id, price_mnt, duration_days, currency, is_active) VALUES ($1,$2,$3,'MNT',true)", [plan.id, input.price_mnt, input.duration_days]);
    }
    await writeAudit(tx, {
      actorId: admin.id, actorRole: admin.role, action: "PLAN_UPDATED", entityType: "plan", entityId: plan.id, summary: `Багц шинэчлэв: ${code}`,
      before: cur ? { price_mnt: cur.price_mnt, duration_days: cur.duration_days } : null,
      after: { price_mnt: input.price_mnt, duration_days: input.duration_days, is_active: input.is_active ?? plan.is_active, is_visible: input.is_visible ?? plan.is_visible },
      correlationId: correlationId ?? null,
    });
    return { code, price_mnt: input.price_mnt, duration_days: input.duration_days };
  });
}

export type CouponInput = {
  code: string; name: string; discount_type: "PERCENT" | "FIXED"; discount_value: number; applies_to: "ALL" | "SINGLE_MOVIE" | "PREMIUM";
  max_uses?: number | null; per_user_limit?: number; min_amount_mnt?: number; starts_at?: string | null; ends_at?: string | null; is_active?: boolean;
};

function validateCouponInput(input: CouponInput): void {
  if (!/^[A-Z0-9_-]{3,30}$/.test(input.code)) throw new AppError("VALIDATION_ERROR", 400, { field: "code" });
  if (!Number.isInteger(input.discount_value) || input.discount_value <= 0) throw new AppError("VALIDATION_ERROR", 400, { field: "discount_value" });
  if (input.discount_type === "PERCENT" && input.discount_value > 100) throw new AppError("VALIDATION_ERROR", 400, { field: "discount_value" });
  if (input.starts_at && input.ends_at && new Date(input.starts_at) >= new Date(input.ends_at)) throw new AppError("VALIDATION_ERROR", 400, { field: "ends_at" });
}

export async function upsertCoupon(db: Db, admin: Admin, input: CouponInput, id?: string, correlationId?: string | null) {
  validateCouponInput(input);
  try {
    if (id) {
      const r = await db.query(
        `UPDATE coupons SET code = $2, name = $3, discount_type = $4, discount_value = $5, applies_to = $6, max_uses = $7, per_user_limit = $8,
           min_amount_mnt = $9, starts_at = $10, ends_at = $11, is_active = $12 WHERE id = $1 RETURNING *`,
        [id, input.code, input.name, input.discount_type, input.discount_value, input.applies_to, input.max_uses ?? null, input.per_user_limit ?? 1, input.min_amount_mnt ?? 0, input.starts_at ?? null, input.ends_at ?? null, input.is_active ?? true],
      );
      if (r.rows.length === 0) throw new AppError("NOT_FOUND", 404);
      await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "COUPON_UPDATED", entityType: "coupon", entityId: id, summary: `Купон: ${input.code}`, correlationId: correlationId ?? null });
      return r.rows[0];
    }
    const r = await db.query(
      `INSERT INTO coupons(code, name, discount_type, discount_value, applies_to, max_uses, per_user_limit, min_amount_mnt, starts_at, ends_at, is_active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [input.code, input.name, input.discount_type, input.discount_value, input.applies_to, input.max_uses ?? null, input.per_user_limit ?? 1, input.min_amount_mnt ?? 0, input.starts_at ?? null, input.ends_at ?? null, input.is_active ?? true, admin.id],
    );
    await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "COUPON_CREATED", entityType: "coupon", entityId: r.rows[0].id, summary: `Купон: ${input.code}`, after: { discount_type: input.discount_type, discount_value: input.discount_value }, correlationId: correlationId ?? null });
    return r.rows[0];
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("CODE_TAKEN", 409);
    throw err;
  }
}

export async function deleteCoupon(db: Db, admin: Admin, id: string) {
  const used = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM coupon_redemptions WHERE coupon_id = $1", [id]);
  if (Number(used.rows[0]?.c ?? 0) > 0) {
    await db.query("UPDATE coupons SET is_active = false WHERE id = $1", [id]);
    await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "COUPON_DISABLED", entityType: "coupon", entityId: id, summary: "Ашигласан купоныг идэвхгүй болгосон" });
    return { deactivated: true };
  }
  await db.query("DELETE FROM coupons WHERE id = $1", [id]);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "COUPON_DELETED", entityType: "coupon", entityId: id });
  return { deleted: true };
}

// ───────────────────────── Banners ─────────────────────────
export type BannerInput = { title: string; subtitle?: string | null; movie_id?: string | null; image_url?: string | null; cta_label?: string | null; is_active?: boolean; sort_order?: number; starts_at?: string | null; ends_at?: string | null };

export async function upsertBanner(db: Db, admin: Admin, input: BannerInput, id?: string) {
  if (id) {
    const r = await db.query(
      `UPDATE banners SET title = $2, subtitle = $3, movie_id = $4, image_url = $5, cta_label = $6, is_active = $7, sort_order = $8, starts_at = $9, ends_at = $10 WHERE id = $1 RETURNING *`,
      [id, input.title, input.subtitle ?? null, input.movie_id ?? null, input.image_url ?? null, input.cta_label ?? null, input.is_active ?? true, input.sort_order ?? 0, input.starts_at ?? null, input.ends_at ?? null],
    );
    if (r.rows.length === 0) throw new AppError("NOT_FOUND", 404);
    await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "BANNER_UPDATED", entityType: "banner", entityId: id, summary: input.title });
    return r.rows[0];
  }
  const r = await db.query(
    `INSERT INTO banners(title, subtitle, movie_id, image_url, cta_label, is_active, sort_order, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [input.title, input.subtitle ?? null, input.movie_id ?? null, input.image_url ?? null, input.cta_label ?? null, input.is_active ?? true, input.sort_order ?? 0, input.starts_at ?? null, input.ends_at ?? null],
  );
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "BANNER_CREATED", entityType: "banner", entityId: r.rows[0].id, summary: input.title });
  return r.rows[0];
}

export async function deleteBanner(db: Db, admin: Admin, id: string) {
  const r = await db.query("DELETE FROM banners WHERE id = $1 RETURNING id", [id]);
  if (r.rows.length === 0) throw new AppError("NOT_FOUND", 404);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "BANNER_DELETED", entityType: "banner", entityId: id });
  return { deleted: true };
}

// ───────────────────────── Moderation / support / requests ─────────────────────────
export async function listAdminComments(db: Db, status?: string) {
  const params: unknown[] = [];
  const where = status ? (params.push(status), "WHERE c.status = $1") : "";
  return (await db.query(
    `SELECT c.*, p.name AS user_name, p.email AS user_email, m.title AS movie_title, m.slug AS movie_slug,
       (SELECT count(*)::int FROM comment_reports cr WHERE cr.comment_id = c.id) AS report_count
     FROM comments c JOIN profiles p ON p.id = c.user_id JOIN movies m ON m.id = c.movie_id ${where}
     ORDER BY c.created_at DESC LIMIT 200`,
    params,
  )).rows;
}

export async function moderateComment(db: Db, admin: Admin, id: string, status: "VISIBLE" | "HIDDEN" | "DELETED") {
  const r = await db.query("UPDATE comments SET status = $2, updated_at = now() WHERE id = $1 RETURNING id, user_id", [id, status]);
  if (r.rows.length === 0) throw new AppError("NOT_FOUND", 404);
  if (status !== "VISIBLE") await db.query("UPDATE comment_reports SET status = 'RESOLVED' WHERE comment_id = $1 AND status = 'OPEN'", [id]);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "COMMENT_MODERATED", entityType: "comment", entityId: id, summary: `Сэтгэгдэл: ${status}`, before: {}, after: { status } });
  return { id, status };
}

export async function listAdminReports(db: Db) {
  const comments = (await db.query(
    `SELECT cr.id, cr.comment_id, cr.reason, cr.status, cr.created_at, p.name AS reporter_name, c.body AS comment_body, m.title AS movie_title
     FROM comment_reports cr JOIN profiles p ON p.id = cr.user_id JOIN comments c ON c.id = cr.comment_id JOIN movies m ON m.id = c.movie_id ORDER BY cr.created_at DESC LIMIT 100`,
  )).rows;
  const content = (await db.query(
    `SELECT r.*, p.name AS reporter_name, m.title AS movie_title, m.slug AS movie_slug FROM content_reports r JOIN profiles p ON p.id = r.user_id JOIN movies m ON m.id = r.movie_id ORDER BY r.created_at DESC LIMIT 100`,
  )).rows;
  return { commentReports: comments, contentReports: content };
}

export async function resolveContentReport(db: Db, admin: Admin, id: string, status: "OPEN" | "RESOLVED" | "DISMISSED") {
  const r = await db.query("UPDATE content_reports SET status = $2, resolved_by = $3, resolved_at = CASE WHEN $2 = 'OPEN' THEN NULL ELSE now() END WHERE id = $1 RETURNING id", [id, status, admin.id]);
  if (r.rows.length === 0) throw new AppError("NOT_FOUND", 404);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "CONTENT_REPORT_RESOLVED", entityType: "content_report", entityId: id, after: { status } });
  return { id, status };
}

export async function listAdminTickets(db: Db, status?: string) {
  const params: unknown[] = [];
  const where = status ? (params.push(status), "WHERE t.status = $1") : "";
  const items = (await db.query(
    `SELECT t.*, p.name AS user_name, p.email AS user_email,
       (SELECT count(*)::int FROM ticket_messages tm WHERE tm.ticket_id = t.id) AS message_count
     FROM support_tickets t JOIN profiles p ON p.id = t.user_id ${where} ORDER BY t.updated_at DESC LIMIT 200`,
    params,
  )).rows;
  return items;
}

export async function getAdminTicket(db: Db, id: string) {
  const ticket = (await db.query("SELECT t.*, p.name AS user_name, p.email AS user_email FROM support_tickets t JOIN profiles p ON p.id = t.user_id WHERE t.id = $1", [id])).rows[0];
  if (!ticket) throw new AppError("NOT_FOUND", 404);
  const messages = (await db.query("SELECT * FROM ticket_messages WHERE ticket_id = $1 ORDER BY created_at ASC", [id])).rows;
  return { ticket, messages };
}

export async function replyToTicket(db: Db, admin: Admin, ticketId: string, input: { body: string; status?: "OPEN" | "IN_PROGRESS" | "WAITING_FOR_USER" | "RESOLVED" | "CLOSED" }) {
  const body = input.body.trim();
  if (body.length < 1 || body.length > 4000) throw new AppError("VALIDATION_ERROR", 400, { field: "body" });
  return db.transaction(async (tx) => {
    const t = (await tx.query<{ id: string; user_id: string; ticket_number: string; status: string }>("SELECT id, user_id, ticket_number, status FROM support_tickets WHERE id = $1 FOR UPDATE", [ticketId])).rows[0];
    if (!t) throw new AppError("NOT_FOUND", 404);
    const nextStatus = input.status ?? (t.status === "OPEN" ? "IN_PROGRESS" : t.status);
    await tx.query("INSERT INTO ticket_messages(ticket_id, sender_id, sender_role, body) VALUES ($1,$2,'STAFF',$3)", [ticketId, admin.id, body]);
    await tx.query("UPDATE support_tickets SET status = $2, updated_at = now(), closed_at = CASE WHEN $2 = 'CLOSED' THEN now() ELSE NULL END WHERE id = $1", [ticketId, nextStatus]);
    await createNotification(tx, t.user_id, { type: "SUPPORT", title: `Таны хүсэлтэд хариу ирлээ (${t.ticket_number})`, body: body.slice(0, 300), link: `/account/support/${ticketId}` });
    await writeAudit(tx, { actorId: admin.id, actorRole: admin.role, action: "TICKET_REPLIED", entityType: "support_ticket", entityId: ticketId, summary: `Хүсэлт ${t.ticket_number} хариу`, before: { status: t.status }, after: { status: nextStatus } });
    return { id: ticketId, status: nextStatus };
  });
}

export async function listMovieRequests(db: Db) {
  return (await db.query("SELECT r.*, p.name AS user_name, p.email AS user_email FROM movie_requests r JOIN profiles p ON p.id = r.user_id ORDER BY r.created_at DESC LIMIT 200")).rows;
}

export async function updateMovieRequest(db: Db, admin: Admin, id: string, input: { status: "NEW" | "PLANNED" | "ADDED" | "DECLINED"; admin_note?: string | null }) {
  const r = await db.query("UPDATE movie_requests SET status = $2, admin_note = $3 WHERE id = $1 RETURNING id, user_id", [id, input.status, (input.admin_note ?? "").slice(0, 500) || null]);
  if (r.rows.length === 0) throw new AppError("NOT_FOUND", 404);
  await createNotification(db, r.rows[0].user_id, { type: "SYSTEM", title: "Кино хүсэлтийн хариу", body: `Таны хүсэлтийн төлөв: ${input.status}.${input.admin_note ? " " + input.admin_note : ""}`, link: "/account" });
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "MOVIE_REQUEST_UPDATED", entityType: "movie_request", entityId: id, after: input });
  return { id, status: input.status };
}

// ───────────────────────── Notifications ─────────────────────────
export async function sendAdminNotification(db: Db, admin: Admin, input: { audience: "ALL" | "PREMIUM" | "EXPIRED" | "USER"; userId?: string; title: string; body: string; link?: string | null; emailAlso?: boolean }) {
  let userIds: string[] = [];
  if (input.audience === "USER") {
    if (!input.userId) throw new AppError("VALIDATION_ERROR", 400, { field: "userId" });
    userIds = [input.userId];
  } else if (input.audience === "ALL") {
    userIds = (await db.query<{ id: string }>("SELECT id FROM profiles WHERE status = 'ACTIVE'")).rows.map((r) => r.id);
  } else if (input.audience === "PREMIUM") {
    userIds = (await db.query<{ id: string }>("SELECT DISTINCT user_id AS id FROM entitlements WHERE type = 'PREMIUM' AND revoked_at IS NULL AND expires_at > now()")).rows.map((r) => r.id);
  } else {
    userIds = (await db.query<{ id: string }>("SELECT id FROM profiles WHERE status = 'ACTIVE' AND role_code = 'USER' AND id NOT IN (SELECT user_id FROM entitlements WHERE revoked_at IS NULL AND expires_at > now())")).rows.map((r) => r.id);
  }
  for (const uid of userIds) {
    await createNotification(db, uid, { type: "SYSTEM", title: input.title, body: input.body, link: input.link ?? null, ignorePreferences: true });
  }
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "NOTIFICATION_SENT", entityType: "notification", summary: `Мэдэгдэл илгээв (${input.audience}, ${userIds.length} хэрэглэгч)`, after: { audience: input.audience, recipients: userIds.length, title: input.title } });
  return { recipients: userIds.length, email: input.emailAlso ? "NOT_CONFIGURED" : "NOT_REQUESTED" };
}

// ───────────────────────── Audit / security / system ─────────────────────────
export async function listAuditLogs(db: Db, opts: { q?: string; action?: string; limit: number; offset: number }) {
  const where: string[] = ["1=1"];
  const params: unknown[] = [];
  if (opts.action) { params.push(opts.action); where.push(`a.action = $${params.length}`); }
  if (opts.q) {
    params.push(`%${opts.q.replace(/[%_]/g, (c) => "\\" + c)}%`);
    where.push(`(COALESCE(a.summary,'') ILIKE $${params.length} ESCAPE '\\' OR COALESCE(a.entity_type,'') ILIKE $${params.length} ESCAPE '\\' OR COALESCE(p.email,'') ILIKE $${params.length} ESCAPE '\\')`);
  }
  const w = where.join(" AND ");
  const total = Number((await db.query<{ c: string }>(`SELECT count(*)::text AS c FROM audit_logs a LEFT JOIN profiles p ON p.id = a.actor_id WHERE ${w}`, params)).rows[0]?.c ?? 0);
  const items = (await db.query(
    `SELECT a.*, p.name AS actor_name, p.email AS actor_email FROM audit_logs a LEFT JOIN profiles p ON p.id = a.actor_id WHERE ${w} ORDER BY a.created_at DESC LIMIT ${opts.limit} OFFSET ${opts.offset}`,
    params,
  )).rows;
  const actions = (await db.query<{ action: string }>("SELECT DISTINCT action FROM audit_logs ORDER BY action LIMIT 200")).rows.map((r) => r.action);
  return { items, total, actions };
}

export async function listSecurityEvents(db: Db, opts: { severity?: string; limit: number; offset: number }) {
  const params: unknown[] = [];
  const where = opts.severity ? (params.push(opts.severity), "WHERE s.severity = $1") : "";
  const items = (await db.query(
    `SELECT s.*, p.email AS user_email FROM security_events s LEFT JOIN profiles p ON p.id = s.user_id ${where} ORDER BY s.created_at DESC LIMIT ${opts.limit} OFFSET ${opts.offset}`,
    params,
  )).rows;
  const logins = (await db.query(
    `SELECT l.id, l.email_or_phone, l.success, l.failure_reason, l.ip_hash, l.user_agent, l.created_at, p.email AS user_email
     FROM login_events l LEFT JOIN profiles p ON p.id = l.user_id ORDER BY l.created_at DESC LIMIT 100`,
  )).rows;
  const staff = (await db.query(
    `SELECT id, name, email, role_code, totp_enabled_at, last_login_at, status FROM profiles WHERE role_code <> 'USER' ORDER BY role_code, email`,
  )).rows;
  return { items, logins, staff };
}

export async function listStaff(db: Db) {
  return (await db.query("SELECT id, name, email, role_code, status, totp_enabled_at, last_login_at, created_at FROM profiles WHERE role_code <> 'USER' ORDER BY role_code, name")).rows;
}

export async function updateStaffRole(db: Db, admin: Admin, userId: string, role: string, correlationId?: string | null) {
  if (!["SUPER_ADMIN", "ADMIN", "CONTENT_MANAGER", "PAYMENT_MANAGER", "SUPPORT_AGENT", "ANALYST"].includes(role)) throw new AppError("VALIDATION_ERROR", 400, { field: "role" });
  const target = (await db.query<{ id: string; role_code: string; name: string; email: string | null }>("SELECT id, role_code, name, email FROM profiles WHERE id = $1", [userId])).rows[0];
  if (!target) throw new AppError("USER_NOT_FOUND", 404);
  if (target.id === admin.id && role !== target.role_code) throw new AppError("FORBIDDEN", 403, { reason: "cannot_change_own_role" });
  if (target.role_code === "SUPER_ADMIN" && role !== "SUPER_ADMIN") {
    const c = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM profiles WHERE role_code = 'SUPER_ADMIN' AND status = 'ACTIVE'");
    if (Number(c.rows[0]?.c ?? 0) <= 1) throw new AppError("LAST_SUPER_ADMIN", 409);
  }
  await db.query("UPDATE profiles SET role_code = $2, updated_at = now() WHERE id = $1", [userId, role]);
  await db.query("UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
  await writeAudit(db, { actorId: admin.id, actorRole: admin.role, action: "STAFF_ROLE_UPDATED", entityType: "user", entityId: userId, summary: `Ажилтны эрх: ${target.email ?? target.name} → ${role}`, before: { role: target.role_code }, after: { role }, correlationId: correlationId ?? null });
  return { id: userId, role };
}

export async function getSystemStatus(db: Db) {
  const usage = await storageUsage();
  const [counts, migrations, recentOps, jobs] = await Promise.all([
    db.query<{ table_name: string; rows: string }>(
      `SELECT 'profiles' AS table_name, count(*)::text AS rows FROM profiles UNION ALL SELECT 'movies', count(*)::text FROM movies UNION ALL
       SELECT 'orders', count(*)::text FROM orders UNION ALL SELECT 'entitlements', count(*)::text FROM entitlements UNION ALL
       SELECT 'playback_sessions', count(*)::text FROM playback_sessions UNION ALL SELECT 'audit_logs', count(*)::text FROM audit_logs`,
    ),
    db.query("SELECT version, applied_at FROM schema_migrations ORDER BY version"),
    db.query("SELECT level, event, message, created_at FROM operational_events ORDER BY created_at DESC LIMIT 30"),
    db.query("SELECT state, count(*)::int AS c FROM processing_jobs GROUP BY state"),
  ]);
  let dbOk = true;
  try { await db.query("SELECT 1"); } catch { dbOk = false; }
  return {
    appEnv: (process.env.APP_ENV ?? (process.env.NODE_ENV === "production" ? "production" : "development")),
    db: { ok: dbOk, dialect: db.dialect, migrations: migrations.rows },
    storage: { provider: "LOCAL", usage, r2Configured: r2Configured(), r2AdapterImplemented: false },
    providers: {
      email: emailConfigured() ? "CONFIGURED" : "NOT_CONFIGURED",
      sms: smsConfigured() ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED",
      r2: r2Configured() ? "CONFIGURED_ADAPTER_NOT_IMPLEMENTED" : "NOT_CONFIGURED",
      bankTransfer: (await getBankSettings(db)).bank_name ? "CONFIGURED" : "NOT_CONFIGURED",
      productionHttps: isProduction() ? "ASSUMED_BY_ENV" : "NOT_APPLICABLE_DEV",
    },
    rateLimiter: "IN_MEMORY_SINGLE_INSTANCE",
    counts: counts.rows,
    jobStates: jobs.rows,
    recentOps: recentOps.rows,
  };
}

export async function getAdminSettings(db: Db) {
  const [bank, site, rewards] = await Promise.all([getBankSettings(db), getSiteSettings(db), getRewardSettings(db)]);
  const env = {
    APP_ENV: process.env.APP_ENV ?? "development",
    EMAIL: emailConfigured() ? "CONFIGURED" : "NOT_CONFIGURED",
    SMS: smsConfigured() ? "CONFIGURED" : "NOT_CONFIGURED",
    R2: r2Configured() ? "CONFIGURED_ADAPTER_NOT_IMPLEMENTED" : "NOT_CONFIGURED",
    STORAGE_PROVIDER: process.env.STORAGE_PROVIDER ?? "local",
    DATABASE_DRIVER: process.env.DATABASE_URL ? "pg" : "pglite(local-dev)",
  };
  return { bank, site, rewards, env };
}
