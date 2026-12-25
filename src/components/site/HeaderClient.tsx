"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, ChevronDown, Film, LogOut, Menu, Search, Shield, User as UserIcon, X } from "lucide-react";
import { apiCall } from "@/lib/api-client";
import { APP_NAME, APP_WORDMARK } from "@/lib/constants";

export type HeaderUser = { name: string; email: string | null; roleCode: string; isStaff: boolean } | null;

const NAV = [
  { href: "/movies", label: "Кино" },
  { href: "/series", label: "Цуврал" },
  { href: "/new", label: "Шинэ" },
  { href: "/trending", label: "Тренд" },
  { href: "/coming-soon", label: "Удахгүй" },
  { href: "/genres", label: "Төрөл" },
  { href: "/pricing", label: "Багц үнэ" },
];

type Suggestion = { id: string; slug: string; title: string; type: string; poster_url: string | null; production_year: number | null };

function SearchBox({ autoFocus = false, onDone, id }: { autoFocus?: boolean; onDone?: () => void; id: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 1) {
      setItems([]);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    const t = setTimeout(async () => {
      const res = await apiCall<{ suggestions: Suggestion[] }>(`/api/search/suggestions?q=${encodeURIComponent(term)}`, { signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      setLoading(false);
      if (res.ok) {
        setItems(res.data.suggestions);
        setOpen(true);
      } else {
        setItems([]);
      }
    }, 220);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    setQ("");
    inputRef.current?.blur();
    onDone?.();
    router.push(href);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    if (term) go(`/search?q=${encodeURIComponent(term)}`);
  };

  return (
    <div ref={boxRef} className="relative w-full">
      <form role="search" onSubmit={submit} className="relative">
        <label htmlFor={id} className="sr-only">
          Кино хайх
        </label>
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
        <input
          ref={inputRef}
          id={id}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => items.length > 0 && setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder="Кино, цуврал хайх…"
          autoComplete="off"
          autoFocus={autoFocus}
          className="h-10 w-full rounded-lg border border-white/10 bg-black/60 pr-3 pl-9 text-sm text-white placeholder:text-zinc-400 focus:border-white/40 focus:bg-black/80"
        />
      </form>
      {open && (q.trim().length > 0 || loading) ? (
        <div className="absolute top-full right-0 left-0 z-50 mt-2 overflow-hidden rounded-xl border border-line bg-surface shadow-2xl">
          {loading && items.length === 0 ? <p className="px-4 py-3 text-sm text-zinc-400">Хайж байна…</p> : null}
          {!loading && items.length === 0 ? <p className="px-4 py-3 text-sm text-zinc-400">Илэрц олдсонгүй</p> : null}
          <ul className="max-h-[70vh] overflow-y-auto">
            {items.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => go(`/movies/${s.slug}`)}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-white/5"
                >
                  {s.poster_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={s.poster_url} alt="" className="h-14 w-10 shrink-0 rounded object-cover" />
                  ) : (
                    <span className="flex h-14 w-10 shrink-0 items-center justify-center rounded bg-surface-3 text-zinc-500">
                      <Film className="h-4 w-4" aria-hidden />
                    </span>
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-white">{s.title}</span>
                    <span className="block text-xs text-zinc-400">
                      {[s.production_year, s.type === "SERIES" ? "Цуврал" : "Кино"].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {q.trim() ? (
            <button type="button" onClick={() => go(`/search?q=${encodeURIComponent(q.trim())}`)} className="block w-full border-t border-line px-4 py-2.5 text-left text-xs font-semibold text-zinc-300 hover:bg-white/5 hover:text-white">
              «{q.trim().slice(0, 40)}» — бүх илэрцийг харах →
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function HeaderClient({ user, unreadCount }: { user: HeaderUser; unreadCount: number }) {
  const pathname = usePathname();
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileSearch, setMobileSearch] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const userRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
    setMobileSearch(false);
    setUserOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const isActive = useCallback(
    (href: string) => pathname === href || pathname.startsWith(`${href}/`),
    [pathname],
  );

  async function logout() {
    setLoggingOut(true);
    await apiCall("/api/auth/logout", { method: "POST" });
    setLoggingOut(false);
    setUserOpen(false);
    setMobileOpen(false);
    router.push("/");
    router.refresh();
  }

  const solid = scrolled || mobileOpen;

  return (
    <header className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${solid ? "border-b border-white/[0.06] bg-ink/95 shadow-lg backdrop-blur-md" : "bg-gradient-to-b from-black/85 via-black/45 to-transparent"}`}>
      <div className="container-page flex h-16 items-center gap-3 sm:h-[68px] lg:gap-6">
        <Link href="/" className="flex shrink-0 items-center gap-2 rounded-lg" aria-label={`${APP_NAME} — нүүр хуудас`}>
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-brand shadow-[0_4px_18px_-4px_rgba(229,9,20,0.8)]" aria-hidden>
            <svg viewBox="0 0 24 24" className="h-5 w-5 text-white" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 4.5v15l7.5 0" />
              <path d="M13.5 4.5c2.6 2.2 4 4.7 4 7.5s-1.4 5.3-4 7.5" />
              <circle cx="9.2" cy="8.2" r="0.9" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <span className="font-display text-[17px] leading-none font-extrabold tracking-tight text-white sm:text-lg" aria-hidden>
            {APP_WORDMARK}
          </span>
        </Link>

        <nav aria-label="Үндсэн цэс" className="hidden items-center gap-0.5 lg:flex">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={isActive(n.href) ? "page" : undefined}
              className={`rounded-lg px-2.5 py-2 text-sm font-medium transition-colors xl:px-3 ${isActive(n.href) ? "text-white" : "text-zinc-300 hover:text-white"}`}
            >
              {n.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <div className="hidden w-48 md:block xl:w-64">
            <SearchBox id="site-search-desktop" />
          </div>
          <button
            type="button"
            onClick={() => setMobileSearch((v) => !v)}
            aria-label={mobileSearch ? "Хайлтыг хаах" : "Хайх"}
            aria-expanded={mobileSearch}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-zinc-200 transition-colors hover:bg-white/10 hover:text-white md:hidden"
          >
            {mobileSearch ? <X className="h-5 w-5" aria-hidden /> : <Search className="h-5 w-5" aria-hidden />}
          </button>

          {user ? (
            <>
              <Link
                href="/account/notifications"
                aria-label={unreadCount > 0 ? `Мэдэгдэл — ${unreadCount} уншаагүй` : "Мэдэгдэл"}
                className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg text-zinc-200 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Bell className="h-5 w-5" aria-hidden />
                {unreadCount > 0 ? (
                  <span className="absolute top-1 right-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] leading-4 font-bold text-white">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                ) : null}
              </Link>

              <div ref={userRef} className="relative hidden lg:block">
                <button
                  type="button"
                  onClick={() => setUserOpen((v) => !v)}
                  aria-expanded={userOpen}
                  aria-haspopup="menu"
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-zinc-100 transition-colors hover:bg-white/10"
                >
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-brand/25 text-xs font-bold text-[#ff8a8f]" aria-hidden>
                    {user.name.trim().charAt(0).toUpperCase() || "Х"}
                  </span>
                  <span className="max-w-28 truncate">{user.name}</span>
                  <ChevronDown className={`h-4 w-4 text-zinc-400 transition-transform ${userOpen ? "rotate-180" : ""}`} aria-hidden />
                </button>
                {userOpen ? (
                  <div role="menu" className="animate-rise-in absolute right-0 mt-2 w-64 overflow-hidden rounded-xl border border-line bg-surface shadow-2xl">
                    <div className="border-b border-line px-4 py-3">
                      <p className="truncate text-sm font-semibold text-white">{user.name}</p>
                      <p className="truncate text-xs text-zinc-400">{user.email ?? "Имэйлгүй бүртгэл"}</p>
                    </div>
                    <div className="py-1.5">
                      <Link href="/account" role="menuitem" className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-zinc-200 hover:bg-white/5 hover:text-white">
                        <UserIcon className="h-4 w-4 text-zinc-400" aria-hidden /> Миний бүртгэл
                      </Link>
                      <Link href="/account/payments" role="menuitem" className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-zinc-200 hover:bg-white/5 hover:text-white">
                        <Film className="h-4 w-4 text-zinc-400" aria-hidden /> Төлбөр, захиалга
                      </Link>
                      {user.isStaff ? (
                        <Link href="/admin" role="menuitem" className="flex items-center gap-2.5 px-4 py-2.5 text-sm text-zinc-200 hover:bg-white/5 hover:text-white">
                          <Shield className="h-4 w-4 text-zinc-400" aria-hidden /> Админ панел
                        </Link>
                      ) : null}
                    </div>
                    <div className="border-t border-line py-1.5">
                      <button type="button" role="menuitem" onClick={logout} disabled={loggingOut} className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-zinc-200 hover:bg-white/5 hover:text-white disabled:opacity-50">
                        <LogOut className="h-4 w-4 text-zinc-400" aria-hidden /> {loggingOut ? "Гарч байна…" : "Гарах"}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="hidden items-center gap-2 sm:flex">
              <Link href="/login" className="btn-ghost btn-sm">
                Нэвтрэх
              </Link>
              <Link href="/register" className="btn-primary btn-sm">
                Бүртгүүлэх
              </Link>
            </div>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? "Цэсийг хаах" : "Цэс нээх"}
            aria-expanded={mobileOpen}
            aria-controls="mobile-menu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-zinc-100 transition-colors hover:bg-white/10 lg:hidden"
          >
            {mobileOpen ? <X className="h-6 w-6" aria-hidden /> : <Menu className="h-6 w-6" aria-hidden />}
          </button>
        </div>
      </div>

      {mobileSearch ? (
        <div className="container-page border-t border-white/5 py-3 md:hidden">
          <SearchBox id="site-search-mobile" autoFocus onDone={() => setMobileSearch(false)} />
        </div>
      ) : null}

      {mobileOpen ? (
        <div id="mobile-menu" className="animate-fade-in max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-white/5 bg-ink/98 backdrop-blur-md lg:hidden">
          <nav aria-label="Мобайл цэс" className="container-page grid grid-cols-2 gap-2 py-4">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                aria-current={isActive(n.href) ? "page" : undefined}
                className={`rounded-xl border px-4 py-3 text-sm font-semibold transition-colors ${isActive(n.href) ? "border-brand/60 bg-brand/15 text-white" : "border-line bg-surface text-zinc-200 hover:border-zinc-500"}`}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="container-page border-t border-line py-4">
            {user ? (
              <div className="space-y-2">
                <div className="mb-3 flex items-center gap-3">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-brand/25 text-sm font-bold text-[#ff8a8f]" aria-hidden>
                    {user.name.trim().charAt(0).toUpperCase() || "Х"}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">{user.name}</p>
                    <p className="truncate text-xs text-zinc-400">{user.email ?? "Имэйлгүй бүртгэл"}</p>
                  </div>
                </div>
                <Link href="/account" className="btn-outline w-full justify-start">
                  <UserIcon className="h-4 w-4" aria-hidden /> Миний бүртгэл
                </Link>
                <Link href="/account/payments" className="btn-outline w-full justify-start">
                  <Film className="h-4 w-4" aria-hidden /> Төлбөр, захиалга
                </Link>
                {user.isStaff ? (
                  <Link href="/admin" className="btn-outline w-full justify-start">
                    <Shield className="h-4 w-4" aria-hidden /> Админ панел
                  </Link>
                ) : null}
                <button type="button" onClick={logout} disabled={loggingOut} className="btn-secondary w-full justify-start">
                  <LogOut className="h-4 w-4" aria-hidden /> {loggingOut ? "Гарч байна…" : "Гарах"}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Link href="/login" className="btn-outline">
                  Нэвтрэх
                </Link>
                <Link href="/register" className="btn-primary">
                  Бүртгүүлэх
                </Link>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </header>
  );
}
