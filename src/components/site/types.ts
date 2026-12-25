import type { AccessLabel } from "@/lib/access";
import { formatDuration } from "@/lib/time";

/** Картын доогуурх товч мэдээлэл: "2026 · 1 цаг 42 мин" / "2026 · 3 анги". */
export function metaLine(movie: { production_year: number | null; type: "MOVIE" | "SERIES"; episode_count: number; duration_seconds: number | null }): string {
  const parts: string[] = [];
  if (movie.production_year) parts.push(String(movie.production_year));
  if (movie.type === "SERIES") parts.push(movie.episode_count > 0 ? `${movie.episode_count} анги` : "Цуврал");
  else if (movie.duration_seconds) parts.push(formatDuration(movie.duration_seconds));
  return parts.join(" · ");
}

export type CardBadge = { label: AccessLabel; text: string };

export type CardMovie = {
  id: string;
  slug: string;
  title: string;
  poster_url: string | null;
  backdrop_url: string | null;
  type: "MOVIE" | "SERIES";
  production_year: number | null;
  rating_avg: number;
  rating_count: number;
  view_count: number;
  episode_count: number;
  duration_seconds: number | null;
  is_coming_soon: boolean;
  coming_soon_at?: string | null;
  genres: { slug: string; name: string }[];
  badge: CardBadge;
};

export type ContinueItem = {
  movieId: string;
  episodeId: string | null;
  slug: string;
  title: string;
  poster_url: string | null;
  backdrop_url: string | null;
  episodeLabel: string | null;
  percent: number;
  positionSeconds: number;
  updatedAt: string;
};

export type BannerItem = {
  id: string;
  title: string;
  subtitle: string | null;
  image_url: string | null;
  cta_label: string | null;
  movie_id: string | null;
  movie_slug: string | null;
  movie_title: string | null;
};
