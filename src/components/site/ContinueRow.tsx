"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Play } from "lucide-react";
import type { ContinueItem } from "./types";

/** Үргэлжлүүлэн үзэх эгнээ — watch_progress дээр суурилсан бодит түүх. */
export function ContinueRow({ items, title = "Үргэлжлүүлэн үзэх" }: { items: ContinueItem[]; title?: string }) {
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
  }, [update, items.length]);

  if (items.length === 0) return null;
  const scrollBy = (dir: 1 | -1) => scroller.current?.scrollBy({ left: dir * Math.max(260, (scroller.current?.clientWidth ?? 0) * 0.8), behavior: "smooth" });

  return (
    <section className="py-4 sm:py-5" aria-label={title}>
      <div className="container-page mb-3 flex items-end justify-between gap-3">
        <h2 className="font-display text-lg font-extrabold text-white sm:text-xl">{title}</h2>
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
      <div ref={scroller} className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-4 pb-2 sm:gap-4 sm:px-6 lg:px-10" tabIndex={0} role="group" aria-label={`${title} — жагсаалт`}>
        {items.map((it) => {
          const img = it.backdrop_url ?? it.poster_url;
          const href = `/watch/${it.movieId}${it.episodeId ? `?episode=${it.episodeId}` : ""}`;
          return (
            <Link
              key={`${it.movieId}:${it.episodeId ?? ""}`}
              href={href}
              className="group relative aspect-video w-[250px] shrink-0 snap-start overflow-hidden rounded-xl border border-white/5 bg-surface-2 sm:w-[300px] lg:w-[340px]"
              aria-label={`${it.title} — үргэлжлүүлэн үзэх (${it.percent}%)`}
            >
              {img ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={img} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover opacity-90 transition-transform duration-500 group-hover:scale-105" />
              ) : (
                <div className="h-full w-full bg-gradient-to-br from-surface-3 to-surface" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/25 to-transparent" />
              <span className="absolute top-1/2 left-1/2 inline-flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-black shadow-lg transition-transform group-hover:scale-110">
                <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden />
              </span>
              <div className="absolute inset-x-0 bottom-0 p-3">
                <p className="line-clamp-1 text-sm font-bold text-white">{it.title}</p>
                {it.episodeLabel ? <p className="mt-0.5 line-clamp-1 text-[11px] text-zinc-300">{it.episodeLabel}</p> : null}
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/20" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={it.percent} aria-label="Үзсэн хувь">
                  <div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, Math.max(2, it.percent))}%` }} />
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
