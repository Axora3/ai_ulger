import Link from "next/link";
import { Info, Play, Star } from "lucide-react";
import type { CatalogMovie } from "@/server/services/catalog-service";
import type { CardBadge } from "./types";
import { metaLine } from "./types";
import { formatUlaanbaatar } from "@/lib/time";
import { BADGE_CLASS } from "./MovieCard";

/** Нүүр хуудасны гол баннер: онцлох киног том backdrop-тойгоор харуулна. */
export function Hero({ movie, badge, canWatch }: { movie: CatalogMovie; badge: CardBadge; canWatch: boolean }) {
  const img = movie.backdrop_url ?? movie.poster_url;
  const meta = metaLine({ production_year: movie.production_year, type: movie.type, episode_count: Number(movie.episode_count ?? 0), duration_seconds: movie.duration_seconds });
  const rating = movie.rating_avg > 0 ? Number(movie.rating_avg).toFixed(1) : null;
  return (
    <section className="relative isolate overflow-hidden" aria-label={`Онцлох: ${movie.title}`}>
      <div className="absolute inset-0 -z-10">
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img} alt="" fetchPriority="high" className="h-full w-full object-cover object-center sm:object-right" />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-[#2a0508] via-ink to-ink" />
        )}
        <div className="hero-fade absolute inset-0 hidden sm:block" aria-hidden />
        <div className="hero-fade-mobile absolute inset-0 sm:hidden" aria-hidden />
      </div>

      <div className="container-page flex min-h-[78svh] max-w-[1600px] flex-col justify-end pt-28 pb-14 sm:min-h-[82svh] sm:pb-20 lg:min-h-[86svh]">
        <div className="max-w-2xl animate-rise-in">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className={`badge ${BADGE_CLASS[badge.label] ?? "bg-black/80 text-white"}`}>{badge.text}</span>
            <span className="badge bg-white/10 text-zinc-200 backdrop-blur-sm">{movie.type === "SERIES" ? "Цуврал" : "Кино"}</span>
            {movie.is_featured ? <span className="badge bg-brand/25 text-[#ff8a8f]">Онцлох</span> : null}
          </div>
          <h1 className="font-display text-4xl leading-[1.02] font-extrabold tracking-tight text-white drop-shadow-lg sm:text-5xl lg:text-6xl">{movie.title}</h1>
          {movie.hero_tagline ? <p className="mt-3 text-base font-medium text-zinc-100 sm:text-lg">{movie.hero_tagline}</p> : null}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-300">
            {meta ? <span>{meta}</span> : null}
            {movie.age_rating ? <span className="rounded border border-white/25 px-1.5 text-xs leading-5">{movie.age_rating}</span> : null}
            {rating ? (
              <span className="inline-flex items-center gap-1 font-semibold text-gold">
                <Star className="h-3.5 w-3.5 fill-current" aria-hidden />
                {rating}
              </span>
            ) : null}
            {movie.is_coming_soon && movie.coming_soon_at ? <span className="text-amber-300">{formatUlaanbaatar(movie.coming_soon_at, false)}-нд нээгдэнэ</span> : null}
          </div>
          <p className="mt-4 line-clamp-3 max-w-xl text-sm leading-relaxed text-zinc-200 sm:text-base">{movie.description}</p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            {canWatch ? (
              <Link href={`/watch/${movie.id}`} className="btn-light btn-lg min-w-36">
                <Play className="h-5 w-5 fill-current" aria-hidden />
                Үзэх
              </Link>
            ) : null}
            <Link href={`/movies/${movie.slug}`} className={canWatch ? "btn-secondary btn-lg" : "btn-light btn-lg"}>
              <Info className="h-5 w-5" aria-hidden />
              {movie.is_coming_soon ? "Дэлгэрэнгүй" : canWatch ? "Дэлгэрэнгүй" : "Үзэх / Худалдаж авах"}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
