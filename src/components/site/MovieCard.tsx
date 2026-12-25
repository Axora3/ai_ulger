import Link from "next/link";
import { Play, Star } from "lucide-react";
import { metaLine, type CardMovie } from "./types";

const BADGE_STYLE: Record<string, string> = {
  FREE: "bg-emerald-500/90 text-black",
  PURCHASED: "bg-sky-500/90 text-black",
  PREMIUM: "bg-gold text-black",
  PRICE: "bg-black/80 text-white backdrop-blur-sm",
  COMING_SOON: "bg-amber-500/90 text-black",
  EXPIRED: "bg-zinc-700/90 text-zinc-200",
};

export const BADGE_CLASS: Record<string, string> = BADGE_STYLE;

export function MovieCard({
  movie,
  rank,
  showGenres = false,
  className = "",
}: {
  movie: CardMovie;
  rank?: number;
  showGenres?: boolean;
  className?: string;
}) {
  const meta = metaLine(movie);
  const rating = movie.rating_avg > 0 ? Math.round(movie.rating_avg * 10) / 10 : null;
  return (
    <Link
      href={`/movies/${movie.slug}`}
      className={`group block min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 ${className}`}
      aria-label={`${movie.title} — ${movie.badge.text}`}
    >
      <div className="poster-shadow relative aspect-[2/3] overflow-hidden rounded-xl border border-white/5 bg-surface-2">
        {movie.poster_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={movie.poster_url}
            alt={`${movie.title} постер`}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.06]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-surface-3 to-surface p-4 text-center">
            <span className="font-display text-lg font-bold text-zinc-400">{movie.title}</span>
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/0 to-black/20 opacity-80 transition-opacity group-hover:opacity-100" />
        {rank ? (
          <span
            aria-hidden
            className="font-display absolute bottom-0 left-1.5 text-[64px] leading-none font-extrabold text-white/95 [-webkit-text-stroke:2px_#080808] sm:text-[76px]"
          >
            {rank}
          </span>
        ) : null}
        <span className={`badge absolute top-2 left-2 shadow-lg ${BADGE_STYLE[movie.badge.label] ?? "bg-black/80 text-white"}`}>{movie.badge.text}</span>
        {rating ? (
          <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-gold backdrop-blur-sm">
            <Star className="h-3 w-3 fill-current" aria-hidden />
            {rating.toFixed(1)}
          </span>
        ) : null}
        <span className="absolute right-2 bottom-2 inline-flex h-9 w-9 translate-y-1 items-center justify-center rounded-full bg-white text-black opacity-0 shadow-lg transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
          <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden />
        </span>
        {movie.type === "SERIES" ? (
          <span className="absolute bottom-2 left-2 rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase backdrop-blur-sm">
            Цуврал
          </span>
        ) : null}
      </div>
      <div className="mt-2 px-0.5">
        <p className="line-clamp-2 text-sm leading-snug font-semibold text-zinc-100 transition-colors group-hover:text-white">{movie.title}</p>
        {meta ? <p className="mt-0.5 text-xs text-zinc-400">{meta}</p> : null}
        {showGenres && movie.genres.length > 0 ? (
          <p className="mt-0.5 line-clamp-1 text-xs text-zinc-500">{movie.genres.map((g) => g.name).join(" · ")}</p>
        ) : null}
      </div>
    </Link>
  );
}
