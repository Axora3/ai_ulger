"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CardMovie } from "./types";
import { MovieCard } from "./MovieCard";

/**
 * Хэвтээ гүйлгэгдэх кино жагсаалт. Картууд серверт бэлдэгдсэн (badge/access) байна.
 * Rank өгөгдсөн бол Top 10 хэлбэрээр дугаартай харуулна.
 */
export function MovieRow({
  title,
  note,
  movies,
  ranked = false,
  href,
  linkLabel = "Бүгдийг харах",
  showGenres = false,
}: {
  title: string;
  note?: string;
  movies: CardMovie[];
  ranked?: boolean;
  href?: string;
  linkLabel?: string;
  showGenres?: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const update = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 8);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, []);

  useEffect(() => {
    update();
    const el = scroller.current;
    if (!el) return;
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [update, movies.length]);

  if (movies.length === 0) return null;

  const scrollBy = (dir: 1 | -1) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.85), behavior: "smooth" });
  };

  return (
    <section className="group/row relative py-4 sm:py-5" aria-label={title}>
      <div className="container-page mb-3 flex items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-white sm:text-xl">{title}</h2>
          {note ? <p className="mt-0.5 text-xs text-zinc-400">{note}</p> : null}
        </div>
        <div className="flex items-center gap-2">
          {href ? (
            <Link href={href} className="text-xs font-semibold text-zinc-300 transition-colors hover:text-white sm:text-sm">
              {linkLabel} →
            </Link>
          ) : null}
          <div className="hidden items-center gap-1.5 sm:flex">
            <button
              type="button"
              onClick={() => scrollBy(-1)}
              disabled={!canLeft}
              aria-label={`${title} — зүүн тийш гүйлгэх`}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-surface-2/90 text-white transition-colors hover:bg-surface-3 disabled:opacity-30"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => scrollBy(1)}
              disabled={!canRight}
              aria-label={`${title} — баруун тийш гүйлгэх`}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-surface-2/90 text-white transition-colors hover:bg-surface-3 disabled:opacity-30"
            >
              <ChevronRight className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </div>
      </div>
      <div
        ref={scroller}
        className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-4 pb-2 sm:gap-4 sm:px-6 lg:px-10"
        tabIndex={0}
        role="group"
        aria-label={`${title} — жагсаалт`}
      >
        {movies.map((m, i) => (
          <div key={m.id} className={`snap-start ${ranked ? "w-[148px] shrink-0 sm:w-[172px] lg:w-[188px]" : "w-[142px] shrink-0 sm:w-[164px] lg:w-[182px]"}`}>
            <MovieCard movie={m} rank={ranked ? i + 1 : undefined} showGenres={showGenres} />
          </div>
        ))}
      </div>
    </section>
  );
}
