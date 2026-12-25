import type { Db } from "./db";
import { getEntitlementsForUser } from "./services/entitlements-service";
import { getMovieLabel, type EntitlementLike } from "@/lib/access";
import type { CatalogMovie } from "./services/catalog-service";
import type { BannerItem, CardBadge, CardMovie, ContinueItem } from "@/components/site/types";
export function badgeFor(movie: CatalogMovie, entitlements: EntitlementLike[], now: Date): CardBadge {
  const res = getMovieLabel(movie, entitlements, now);
  if (res.label === "PRICE" && movie.type === "SERIES" && movie.has_free_episode) {
    return { label: "PRICE", text: "Эхний анги үнэгүй" };
  }
  return res;
}

export function toCardMovie(movie: CatalogMovie, entitlements: EntitlementLike[], now: Date): CardMovie {
  return {
    id: movie.id,
    slug: movie.slug,
    title: movie.title,
    poster_url: movie.poster_url,
    backdrop_url: movie.backdrop_url,
    type: movie.type,
    production_year: movie.production_year,
    rating_avg: Number(movie.rating_avg ?? 0),
    rating_count: Number(movie.rating_count ?? 0),
    view_count: Number(movie.view_count ?? 0),
    episode_count: Number(movie.episode_count ?? 0),
    duration_seconds: movie.duration_seconds,
    is_coming_soon: movie.is_coming_soon,
    coming_soon_at: movie.coming_soon_at,
    genres: movie.genres ?? [],
    badge: badgeFor(movie, entitlements, now),
  };
}

/** Хэрэглэгчийн идэвхтэй эрхийг нэг удаа авч, кинонуудыг карт болгон хөрвүүлнэ. */
export async function cardMoviesFor(
  db: Db,
  movies: CatalogMovie[],
  opts: { userId?: string | null; entitlements?: EntitlementLike[]; now?: Date } = {},
): Promise<CardMovie[]> {
  const now = opts.now ?? new Date();
  const ents = opts.entitlements ?? (opts.userId ? await getEntitlementsForUser(db, opts.userId) : []);
  return movies.map((m) => toCardMovie(m, ents, now));
}

export async function getContinueWatching(db: Db, userId: string, limit = 12): Promise<ContinueItem[]> {
  const res = await db.query<{
    movie_id: string; episode_id: string | null; slug: string; title: string; poster_url: string | null; backdrop_url: string | null;
    episode_title: string | null; episode_number: number | null; season_number: number | null;
    position_seconds: number; duration_seconds: number; completion_percent: string | number; updated_at: string;
  }>(
    `SELECT wp.movie_id, wp.episode_id, m.slug, m.title, m.poster_url, m.backdrop_url,
            e.title AS episode_title, e.episode_number, s.season_number,
            wp.position_seconds, wp.duration_seconds, wp.completion_percent, wp.updated_at
     FROM watch_progress wp
     JOIN movies m ON m.id = wp.movie_id
     LEFT JOIN episodes e ON e.id = wp.episode_id
     LEFT JOIN seasons s ON s.id = e.season_id
     WHERE wp.user_id = $1 AND wp.completed = false AND wp.position_seconds > 15
       AND m.status = 'PUBLISHED' AND m.deleted_at IS NULL AND m.is_coming_soon = false
     ORDER BY wp.updated_at DESC LIMIT ${Math.min(30, Math.max(1, limit))}`,
    [userId],
  );
  return res.rows.map((r) => {
    const pct = Number(r.completion_percent);
    const percent = Number.isFinite(pct) && pct > 0 ? Math.min(99, Math.round(pct)) : r.duration_seconds > 0 ? Math.min(99, Math.round((r.position_seconds / r.duration_seconds) * 100)) : 0;
    return {
      movieId: r.movie_id,
      episodeId: r.episode_id,
      slug: r.slug,
      title: r.title,
      poster_url: r.poster_url,
      backdrop_url: r.backdrop_url,
      episodeLabel: r.episode_number != null ? `${r.season_number ?? 1}-р улирал · ${r.episode_number}-р анги${r.episode_title ? ` «${r.episode_title}»` : ""}` : null,
      percent,
      positionSeconds: r.position_seconds,
      updatedAt: r.updated_at,
    };
  });
}

export async function getActiveBanners(db: Db): Promise<BannerItem[]> {
  const res = await db.query<{
    id: string; title: string; subtitle: string | null; image_url: string | null; cta_label: string | null;
    movie_id: string | null; movie_slug: string | null; movie_title: string | null;
  }>(
    `SELECT b.id, b.title, b.subtitle, b.image_url, b.cta_label, b.movie_id, m.slug AS movie_slug, m.title AS movie_title
     FROM banners b LEFT JOIN movies m ON m.id = b.movie_id
     WHERE b.is_active = true AND (b.starts_at IS NULL OR b.starts_at <= now()) AND (b.ends_at IS NULL OR b.ends_at >= now())
     ORDER BY b.sort_order ASC, b.created_at DESC LIMIT 10`,
  );
  return res.rows;
}

export async function getFavoriteIds(db: Db, userId: string): Promise<Set<string>> {
  const res = await db.query<{ movie_id: string }>("SELECT movie_id FROM favorites WHERE user_id = $1", [userId]);
  return new Set(res.rows.map((r) => r.movie_id));
}


