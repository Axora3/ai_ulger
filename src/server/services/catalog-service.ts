import type { Db } from "../db";
import { AppError } from "../errors";
import { normalizeSearch, searchVariants } from "@/lib/normalize";
import type { EpisodeRow, MovieRow } from "./rows";

export type CatalogMovie = MovieRow & {
  genres: { slug: string; name: string }[];
  rating_avg: number;
  rating_count: number;
  view_count: number;
  trending_views: number;
  episode_count: number;
  has_free_episode: boolean;
};

const SELECT_CATALOG = `
  SELECT m.*,
    COALESCE(jsonb_agg(DISTINCT jsonb_build_object('slug', g.slug, 'name', g.name)) FILTER (WHERE g.id IS NOT NULL), '[]'::jsonb) AS genres,
    COALESCE(r.avg_score, 0) AS rating_avg,
    COALESCE(r.rating_count, 0) AS rating_count,
    COALESCE(v.view_count, 0) AS view_count,
    COALESCE(v.trending_views, 0) AS trending_views,
    COALESCE(ec.episode_count, 0) AS episode_count,
    COALESCE(ec.has_free_episode, false) AS has_free_episode
  FROM movies m
  LEFT JOIN movie_genres mg ON mg.movie_id = m.id
  LEFT JOIN genres g ON g.id = mg.genre_id
  LEFT JOIN (SELECT movie_id, avg(score)::float AS avg_score, count(*)::int AS rating_count FROM ratings GROUP BY movie_id) r ON r.movie_id = m.id
  LEFT JOIN (
    SELECT movie_id, count(*)::int AS view_count,
           count(*) FILTER (WHERE last_watched_at > now() - interval '7 days')::int AS trending_views
    FROM watch_history GROUP BY movie_id
  ) v ON v.movie_id = m.id
  LEFT JOIN (
    SELECT movie_id, count(*)::int AS episode_count, bool_or(is_free) AS has_free_episode
    FROM episodes WHERE status = 'PUBLISHED' GROUP BY movie_id
  ) ec ON ec.movie_id = m.id
`;

function mapCatalog(row: Record<string, any>): CatalogMovie {
  return {
    ...(row as MovieRow),
    genres: Array.isArray(row.genres) ? row.genres : JSON.parse(row.genres ?? "[]"),
    rating_avg: Number(row.rating_avg ?? 0),
    rating_count: Number(row.rating_count ?? 0),
    view_count: Number(row.view_count ?? 0),
    trending_views: Number(row.trending_views ?? 0),
    episode_count: Number(row.episode_count ?? 0),
    has_free_episode: Boolean(row.has_free_episode),
  };
}

const PUBLISHED_READY = `m.deleted_at IS NULL AND m.status = 'PUBLISHED' AND m.is_coming_soon = false AND (m.release_date IS NULL OR m.release_date <= CURRENT_DATE)`;

export async function listPublishedMovies(db: Db, opts: { limit?: number; offset?: number; sort?: "newest" | "top" | "trending" | "rating" | "coming" } = {}): Promise<CatalogMovie[]> {
  const limit = Math.min(100, Math.max(1, opts.limit ?? 50));
  const offset = Math.max(0, opts.offset ?? 0);
  let where = PUBLISHED_READY;
  let order = "m.published_at DESC NULLS LAST, m.created_at DESC";
  if (opts.sort === "coming") {
    where = "m.deleted_at IS NULL AND m.status = 'PUBLISHED' AND m.is_coming_soon = true";
    order = "m.coming_soon_at ASC NULLS LAST, m.created_at DESC";
  } else if (opts.sort === "top") {
    order = "view_count DESC, rating_avg DESC, m.published_at DESC NULLS LAST";
  } else if (opts.sort === "trending") {
    order = "trending_views DESC, view_count DESC, rating_avg DESC";
  } else if (opts.sort === "rating") {
    order = "rating_avg DESC, rating_count DESC, view_count DESC";
  }
  const sql = `${SELECT_CATALOG} WHERE ${where} GROUP BY m.id, r.avg_score, r.rating_count, v.view_count, v.trending_views, ec.episode_count, ec.has_free_episode
    ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`;
  const res = await db.query(sql);
  return res.rows.map(mapCatalog);
}

export async function getTop10(db: Db): Promise<{ items: CatalogMovie[]; hasViewData: boolean }> {
  const all = (await listPublishedMovies(db, { limit: 100, sort: "top" })).filter((m) => !m.is_coming_soon);
  const items = all.slice(0, 10);
  return { items, hasViewData: items.some((m) => m.view_count > 0) };
}

export async function getTrending(db: Db, limit = 12): Promise<{ items: CatalogMovie[]; fallback: boolean }> {
  const withViews = (await listPublishedMovies(db, { limit, sort: "trending" })).filter((m) => m.trending_views > 0);
  if (withViews.length > 0) return { items: withViews, fallback: false };
  // Cold-start: сүүлийн 7 хоногийн үзэлт байхгүй бол шинээр нэмэгдсэн киног харуулна.
  return { items: await listPublishedMovies(db, { limit, sort: "newest" }), fallback: true };
}

export async function getGenres(db: Db): Promise<{ id: string; slug: string; name: string; description: string | null; movie_count: number }[]> {
  const res = await db.query<{ id: string; slug: string; name: string; description: string | null; movie_count: number }>(
    `SELECT g.id, g.slug, g.name, g.description,
            (SELECT count(*)::int FROM movie_genres mg JOIN movies m ON m.id = mg.movie_id WHERE mg.genre_id = g.id AND ${PUBLISHED_READY}) AS movie_count
     FROM genres g ORDER BY g.sort_order ASC, g.name ASC`,
  );
  return res.rows;
}

export async function getGenreBySlug(db: Db, slug: string) {
  const res = await db.query<{ id: string; slug: string; name: string; description: string | null }>("SELECT id, slug, name, description FROM genres WHERE slug = $1", [slug]);
  return res.rows[0] ?? null;
}

export async function getMovieGenres(db: Db, movieId: string): Promise<{ slug: string; name: string }[]> {
  const res = await db.query<{ slug: string; name: string }>(
    "SELECT g.slug, g.name FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id WHERE mg.movie_id = $1 ORDER BY g.sort_order, g.name",
    [movieId],
  );
  return res.rows;
}

export async function getMovieTags(db: Db, movieId: string): Promise<{ slug: string; name: string }[]> {
  const res = await db.query<{ slug: string; name: string }>(
    "SELECT t.slug, t.name FROM content_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.movie_id = $1 ORDER BY t.name",
    [movieId],
  );
  return res.rows;
}

export async function getPublishedMovieBySlug(db: Db, slug: string): Promise<CatalogMovie | null> {
  const res = await db.query(
    `${SELECT_CATALOG} WHERE m.slug = $1 AND m.deleted_at IS NULL AND m.status = 'PUBLISHED'
     GROUP BY m.id, r.avg_score, r.rating_count, v.view_count, v.trending_views, ec.episode_count, ec.has_free_episode`,
    [slug],
  );
  return res.rows[0] ? mapCatalog(res.rows[0]) : null;
}

export async function getPublishedMovieById(db: Db, id: string): Promise<CatalogMovie | null> {
  const res = await db.query(
    `${SELECT_CATALOG} WHERE m.id = $1 AND m.deleted_at IS NULL AND m.status = 'PUBLISHED'
     GROUP BY m.id, r.avg_score, r.rating_count, v.view_count, v.trending_views, ec.episode_count, ec.has_free_episode`,
    [id],
  );
  return res.rows[0] ? mapCatalog(res.rows[0]) : null;
}

export async function getMovieById(db: Db, id: string): Promise<CatalogMovie | null> {
  const res = await db.query(
    `${SELECT_CATALOG} WHERE m.id = $1 GROUP BY m.id, r.avg_score, r.rating_count, v.view_count, v.trending_views, ec.episode_count, ec.has_free_episode`,
    [id],
  );
  return res.rows[0] ? mapCatalog(res.rows[0]) : null;
}

export type SeasonWithEpisodes = {
  id: string; season_number: number; title: string;
  episodes: (EpisodeRow & { progress_position?: number; progress_completed?: boolean })[];
};

export async function getSeasonsWithEpisodes(db: Db, movieId: string, onlyPublished = true): Promise<SeasonWithEpisodes[]> {
  const seasons = await db.query<{ id: string; season_number: number; title: string }>(
    "SELECT id, season_number, title FROM seasons WHERE movie_id = $1 ORDER BY season_number ASC",
    [movieId],
  );
  const eps = await db.query<EpisodeRow>(
    `SELECT e.* FROM episodes e JOIN seasons s ON s.id = e.season_id
     WHERE e.movie_id = $1 ${onlyPublished ? "AND e.status = 'PUBLISHED'" : ""}
     ORDER BY s.season_number ASC, e.episode_number ASC`,
    [movieId],
  );
  return seasons.rows.map((s) => ({ ...s, episodes: eps.rows.filter((e) => e.season_id === s.id) }));
}

export async function getSimilarMovies(db: Db, movieId: string, limit = 6): Promise<CatalogMovie[]> {
  const genres = await getMovieGenres(db, movieId);
  const tags = await getMovieTags(db, movieId);
  const genreSlugs = genres.map((g) => g.slug);
  const tagSlugs = tags.map((t) => t.slug);
  if (genreSlugs.length === 0 && tagSlugs.length === 0) {
    return (await listPublishedMovies(db, { limit: limit + 1, sort: "top" })).filter((m) => m.id !== movieId).slice(0, limit);
  }
  const all = await listPublishedMovies(db, { limit: 100, sort: "top" });
  const tagRes = await db.query<{ movie_id: string; slug: string }>(
    "SELECT ct.movie_id, t.slug FROM content_tags ct JOIN tags t ON t.id = ct.tag_id",
  );
  const tagMap = new Map<string, Set<string>>();
  for (const r of tagRes.rows) {
    if (!tagMap.has(r.movie_id)) tagMap.set(r.movie_id, new Set());
    tagMap.get(r.movie_id)!.add(r.slug);
  }
  return all
    .filter((m) => m.id !== movieId)
    .map((m) => {
      const gOverlap = m.genres.filter((g) => genreSlugs.includes(g.slug)).length;
      const tSet = tagMap.get(m.id) ?? new Set<string>();
      const tOverlap = tagSlugs.filter((t) => tSet.has(t)).length;
      return { m, score: gOverlap * 3 + tOverlap * 2 + Math.log10(m.view_count + 1) + m.rating_avg / 3 };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.m);
}

// ───────────────────────── Recommendations (local algorithm) ─────────────────────────
export type RecommendationResult = { items: CatalogMovie[]; fallback: boolean; reason: string };

/**
 * Local recommendation: хэрэглэгчийн үзсэн/дуртай киног төрөл, tag-аар нь төлөөлж,
 * бусад киноног тухайн төрөл/tag таарсан байдал + үзэлт + үнэлгээгээр оноож эрэмбэлнэ.
 * Өгөгдөл хүрэлцэхгүй бол cold-start (өндөр үнэлгээ/үзэлттэй) жагсаалт буцаана.
 */
export async function getRecommendations(db: Db, userId: string | null, limit = 12): Promise<RecommendationResult> {
  const all = (await listPublishedMovies(db, { limit: 100, sort: "newest" })).filter((m) => !m.is_coming_soon);
  if (!userId) {
    const items = [...all].sort((a, b) => b.rating_avg - a.rating_avg || b.view_count - a.view_count).slice(0, limit);
    return { items, fallback: true, reason: "guest_cold_start" };
  }
  const hist = await db.query<{ movie_id: string }>(
    "SELECT movie_id FROM watch_history WHERE user_id = $1 ORDER BY last_watched_at DESC LIMIT 50",
    [userId],
  );
  const favs = await db.query<{ movie_id: string }>("SELECT movie_id FROM favorites WHERE user_id = $1 LIMIT 50", [userId]);
  const seedIds = new Set<string>([...hist.rows.map((r) => r.movie_id), ...favs.rows.map((r) => r.movie_id)]);
  if (seedIds.size === 0) {
    const items = [...all].sort((a, b) => b.rating_avg - a.rating_avg || b.view_count - a.view_count).slice(0, limit);
    return { items, fallback: true, reason: "user_cold_start" };
  }
  const genreCount = new Map<string, number>();
  const tagCount = new Map<string, number>();
  const seedTags = await db.query<{ movie_id: string; slug: string }>(
    "SELECT ct.movie_id, t.slug FROM content_tags ct JOIN tags t ON t.id = ct.tag_id",
  );
  const tagsByMovie = new Map<string, string[]>();
  for (const r of seedTags.rows) {
    if (!tagsByMovie.has(r.movie_id)) tagsByMovie.set(r.movie_id, []);
    tagsByMovie.get(r.movie_id)!.push(r.slug);
  }
  for (const m of all) {
    if (!seedIds.has(m.id)) continue;
    // Сүүлд үзсэн кино илүү их жинтэй.
    const weight = hist.rows.length > 0 && hist.rows[0].movie_id === m.id ? 2 : 1;
    for (const g of m.genres) genreCount.set(g.slug, (genreCount.get(g.slug) ?? 0) + weight);
    for (const t of tagsByMovie.get(m.id) ?? []) tagCount.set(t, (tagCount.get(t) ?? 0) + weight);
  }
  const candidates = all.filter((m) => !seedIds.has(m.id));
  if (candidates.length === 0) return { items: [], fallback: true, reason: "no_unwatched_content" };
  const scored = candidates.map((m) => {
    let score = 0;
    for (const g of m.genres) score += (genreCount.get(g.slug) ?? 0) * 3;
    for (const t of tagsByMovie.get(m.id) ?? []) score += (tagCount.get(t) ?? 0) * 2;
    score += Math.log10(m.view_count + 1) * 2 + m.rating_avg / 2 + (m.is_featured ? 0.5 : 0);
    // Шинэ контентод бага зэрэг түлхэц.
    score += Math.max(0, 1 - (Date.now() - new Date(m.created_at).getTime()) / (30 * 86_400_000));
    return { m, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return { items: scored.slice(0, limit).map((s) => s.m), fallback: false, reason: "personalized" };
}

// ───────────────────────── Search & filters ─────────────────────────
export type SearchParams = {
  q?: string;
  genre?: string;
  year?: number | null;
  minRating?: number | null;
  access?: "FREE" | "PAID" | null;
  type?: "MOVIE" | "SERIES" | null;
  sort?: "newest" | "rating" | "popular" | "title" | "year";
  page?: number;
  pageSize?: number;
};

export async function searchMovies(db: Db, params: SearchParams): Promise<{ items: CatalogMovie[]; total: number; page: number; pageSize: number; totalPages: number }> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const pageSize = Math.min(48, Math.max(1, Math.floor(params.pageSize ?? 24)));
  const where: string[] = [PUBLISHED_READY];
  const aggWhere: string[] = [];
  const values: unknown[] = [];
  const add = (v: unknown): string => {
    values.push(v);
    return `$${values.length}`;
  };

  const q = (params.q ?? "").trim().slice(0, 100);
  if (q) {
    const variants = Array.from(new Set([q, ...searchVariants(q), normalizeSearch(q)].filter(Boolean)));
    const ors: string[] = [];
    for (const v of variants) {
      const p = add(`%${v.replace(/[%_]/g, (c) => "\\" + c)}%`);
      ors.push(`(m.title ILIKE ${p} ESCAPE '\\' OR COALESCE(m.original_title,'') ILIKE ${p} ESCAPE '\\' OR m.description ILIKE ${p} ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM movie_genres mg2 JOIN genres g2 ON g2.id = mg2.genre_id WHERE mg2.movie_id = m.id AND g2.name ILIKE ${p} ESCAPE '\\')
        OR EXISTS (SELECT 1 FROM content_tags ct2 JOIN tags t2 ON t2.id = ct2.tag_id WHERE ct2.movie_id = m.id AND t2.name ILIKE ${p} ESCAPE '\\'))`);
    }
    where.push(`(${ors.join(" OR ")})`);
  }
  if (params.genre) {
    const p = add(params.genre);
    where.push(`EXISTS (SELECT 1 FROM movie_genres mg3 JOIN genres g3 ON g3.id = mg3.genre_id WHERE mg3.movie_id = m.id AND g3.slug = ${p})`);
  }
  if (params.year && Number.isFinite(params.year)) {
    const p = add(Math.floor(params.year));
    where.push(`m.production_year = ${p}`);
  }
  if (params.access === "FREE" || params.access === "PAID") {
    const p = add(params.access);
    where.push(`m.access_type = ${p}`);
  }
  if (params.type === "MOVIE" || params.type === "SERIES") {
    const p = add(params.type);
    where.push(`m.type = ${p}`);
  }
  if (params.minRating && params.minRating > 0) {
    const p = add(params.minRating);
    aggWhere.push(`COALESCE(r.avg_score, 0) >= ${p}`);
  }

  const whereSql = where.join(" AND ");
  const havingSql = aggWhere.length > 0 ? `HAVING ${aggWhere.join(" AND ")}` : "";
  const sortMap: Record<string, string> = {
    newest: "m.published_at DESC NULLS LAST, m.created_at DESC",
    rating: "rating_avg DESC, rating_count DESC, m.title ASC",
    popular: "view_count DESC, rating_avg DESC",
    title: "m.title ASC",
    year: "m.production_year DESC NULLS LAST, m.created_at DESC",
  };
  const order = sortMap[params.sort ?? "newest"] ?? sortMap.newest;

  const listSql = `${SELECT_CATALOG} WHERE ${whereSql}
    GROUP BY m.id, r.avg_score, r.rating_count, v.view_count, v.trending_views, ec.episode_count, ec.has_free_episode
    ${havingSql} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const items = (await db.query(listSql, values)).rows.map(mapCatalog);

  // Нийт тоог aggregate-гүйгээр тусад нь тооцно (minRating байвал rating subquery-тэй).
  const countValues = [...values];
  const countSql = `SELECT count(*)::int AS c FROM movies m
    LEFT JOIN (SELECT movie_id, avg(score)::float AS avg_score FROM ratings GROUP BY movie_id) r ON r.movie_id = m.id
    WHERE ${whereSql} ${aggWhere.length > 0 ? "AND " + aggWhere.join(" AND ") : ""}`;
  const total = Number((await db.query<{ c: number }>(countSql, countValues)).rows[0]?.c ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return { items, total, page, pageSize, totalPages };
}

export async function getSearchSuggestions(db: Db, q: string, limit = 6): Promise<{ id: string; slug: string; title: string; type: string; poster_url: string | null; production_year: number | null }[]> {
  const clean = q.trim().slice(0, 60);
  if (clean.length < 1) return [];
  const variants = Array.from(new Set([clean, ...searchVariants(clean)]));
  const values: unknown[] = [];
  const ors: string[] = [];
  for (const v of variants) {
    values.push(`%${v.replace(/[%_]/g, (c) => "\\" + c)}%`);
    ors.push(`(m.title ILIKE $${values.length} ESCAPE '\\' OR COALESCE(m.original_title,'') ILIKE $${values.length} ESCAPE '\\')`);
  }
  const res = await db.query<{ id: string; slug: string; title: string; type: string; poster_url: string | null; production_year: number | null }>(
    `SELECT m.id, m.slug, m.title, m.type, m.poster_url, m.production_year FROM movies m
     WHERE ${PUBLISHED_READY} AND (${ors.join(" OR ")})
     ORDER BY m.is_featured DESC, m.published_at DESC NULLS LAST LIMIT ${Math.min(10, Math.max(1, limit))}`,
    values,
  );
  return res.rows;
}

export async function getCronExpiringEntitlements(db: Db, now = new Date()): Promise<{ userId: string; title: string; body: string }[]> {
  // Дуусахад 3 хоног буюу түүнээс бага хугацаа үлдсэн, идэвхтэй эрхүүдэд нэг удаа сануулга (scheduled_jobs-оор давхардал хянана).
  const rows = await db.query<{ user_id: string; type: string; expires_at: string }>(
    `SELECT DISTINCT ON (user_id) user_id, type, expires_at FROM entitlements
     WHERE revoked_at IS NULL AND expires_at > $1 AND expires_at <= $1 + interval '3 days'
     ORDER BY user_id, expires_at DESC`,
    [now],
  );
  return rows.rows.map((r) => ({
    userId: r.user_id,
    title: "Үзэх эрх удахгүй дуусна",
    body: `Таны ${r.type === "PREMIUM" ? "PREMIUM" : "киноны"} эрх удахгүй дуусна. Эрхээ сунгаж, үзэж байгаа киногоо үргэлжлүүлээрэй.`,
  }));
}

export async function assertMovieExists(db: Db, idOrSlug: string): Promise<MovieRow> {
  const res = await db.query<MovieRow>("SELECT * FROM movies WHERE (id::text = $1 OR slug = $1) AND deleted_at IS NULL", [idOrSlug]);
  if (res.rows.length === 0) throw new AppError("MOVIE_NOT_FOUND", 404);
  return res.rows[0];
}
