import Link from "next/link";
import type { ReactNode } from "react";
import { CONTENT_STATUS_LABELS, PAYMENT_STATUS_LABELS, TICKET_STATUS_LABELS, JOB_STATE_LABELS } from "@/lib/constants";

export type Tone = "neutral" | "success" | "warning" | "danger" | "info" | "brand" | "gold";

const TONE_CLASS: Record<Tone, string> = {
  neutral: "bg-white/10 text-zinc-200",
  success: "bg-emerald-500/15 text-emerald-300",
  warning: "bg-amber-500/15 text-amber-300",
  danger: "bg-red-500/15 text-red-300",
  info: "bg-sky-500/15 text-sky-300",
  brand: "bg-brand/20 text-[#ff7b80]",
  gold: "bg-gold/15 text-gold",
};

export function Badge({ children, tone = "neutral", className = "" }: { children: ReactNode; tone?: Tone; className?: string }) {
  return <span className={`badge ${TONE_CLASS[tone]} ${className}`}>{children}</span>;
}

const PAYMENT_TONES: Record<string, Tone> = {
  CREATED: "neutral",
  AWAITING_PAYMENT: "warning",
  SUBMITTED: "info",
  UNDER_REVIEW: "info",
  APPROVED: "success",
  REJECTED: "danger",
  EXPIRED: "neutral",
  CANCELLED: "neutral",
  REFUND_REQUESTED: "warning",
  REFUND_APPROVED: "info",
  REFUND_REJECTED: "danger",
  REFUNDED: "neutral",
};

export function StatusBadge({ status, labels = PAYMENT_STATUS_LABELS }: { status: string; labels?: Record<string, string> }) {
  const tone: Tone =
    PAYMENT_TONES[status] ??
    (["PUBLISHED", "READY", "ACTIVE", "VISIBLE", "RESOLVED", "APPROVED", "ADDED", "QUALIFIED", "REWARDED", "CONFIGURED"].includes(status)
      ? "success"
      : ["FAILED", "HIDDEN", "BLOCKED", "REJECTED", "DECLINED", "DISMISSED", "CLOSED", "NOT_CONFIGURED"].includes(status)
        ? "danger"
        : ["DRAFT", "QUEUED", "PROCESSING", "UPLOADING", "VALIDATING", "PACKAGING", "VERIFYING", "OPEN", "NEW", "IN_PROGRESS", "PLANNED", "PENDING", "REQUESTED", "WAITING_FOR_USER", "REFUND_REQUESTED", "UNDER_REVIEW", "SUBMITTED", "AWAITING_PAYMENT"].includes(status)
          ? "warning"
          : "neutral");
  return <Badge tone={tone}>{labels[status] ?? status}</Badge>;
}

export function OrderStatusBadge({ status }: { status: string }) {
  return <StatusBadge status={status} labels={PAYMENT_STATUS_LABELS} />;
}
export function ContentStatusBadge({ status }: { status: string }) {
  return <StatusBadge status={status} labels={CONTENT_STATUS_LABELS} />;
}
export function TicketStatusBadge({ status }: { status: string }) {
  return <StatusBadge status={status} labels={TICKET_STATUS_LABELS} />;
}
export function JobStateBadge({ state }: { state: string }) {
  return <StatusBadge status={state} labels={JOB_STATE_LABELS} />;
}

export function Alert({ tone = "danger", title, children }: { tone?: "danger" | "success" | "warning" | "info"; title?: string; children?: ReactNode }) {
  const cls =
    tone === "success"
      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
      : tone === "warning"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-100"
        : tone === "info"
          ? "border-sky-500/40 bg-sky-500/10 text-sky-100"
          : "border-red-500/40 bg-red-500/10 text-red-100";
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={`rounded-lg border px-4 py-3 text-sm leading-relaxed ${cls}`}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {children ? <div className={title ? "mt-1 opacity-95" : ""}>{children}</div> : null}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-surface/60 px-6 py-12 text-center">
      <p className="font-display text-lg font-bold text-white">{title}</p>
      {description ? <p className="max-w-md text-sm text-muted">{description}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function PageHeading({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow ? <p className="mb-1 text-xs font-semibold tracking-[0.18em] text-brand uppercase">{eyebrow}</p> : null}
        <h1 className="font-display text-2xl font-extrabold text-white sm:text-3xl">{title}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-sm text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function StatCard({ label, value, hint, href }: { label: string; value: ReactNode; hint?: string; href?: string }) {
  const inner = (
    <div className="card h-full p-4 transition-colors hover:border-zinc-600">
      <p className="text-xs font-medium tracking-wide text-zinc-400">{label}</p>
      <p className="font-display mt-1 text-2xl font-extrabold text-white">{value}</p>
      {hint ? <p className="mt-1 text-xs text-zinc-500">{hint}</p> : null}
    </div>
  );
  return href ? (
    <Link href={href} className="block rounded-xl focus-visible:outline-2">
      {inner}
    </Link>
  ) : (
    inner
  );
}

export function Divider() {
  return <hr className="my-6 border-line" />;
}

export function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
      <dt className="w-44 shrink-0 text-xs font-semibold tracking-wide text-zinc-400 uppercase sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 flex-1 text-sm break-words text-zinc-100">{children}</dd>
    </div>
  );
}

export function Pagination({ page, totalPages, makeHref }: { page: number; totalPages: number; makeHref: (p: number) => string }) {
  if (totalPages <= 1) return null;
  const pages: number[] = [];
  for (let p = Math.max(1, page - 2); p <= Math.min(totalPages, page + 2); p++) pages.push(p);
  return (
    <nav aria-label="Хуудаслалт" className="mt-6 flex flex-wrap items-center justify-center gap-2">
      {page > 1 ? (
        <Link href={makeHref(page - 1)} className="btn-outline btn-sm">
          ← Өмнөх
        </Link>
      ) : null}
      {pages[0] > 1 ? (
        <>
          <Link href={makeHref(1)} className="btn-ghost btn-sm">
            1
          </Link>
          {pages[0] > 2 ? <span className="px-1 text-zinc-500">…</span> : null}
        </>
      ) : null}
      {pages.map((p) => (
        <Link key={p} href={makeHref(p)} aria-current={p === page ? "page" : undefined} className={p === page ? "btn-light btn-sm" : "btn-ghost btn-sm"}>
          {p}
        </Link>
      ))}
      {pages[pages.length - 1] < totalPages ? (
        <>
          {pages[pages.length - 1] < totalPages - 1 ? <span className="px-1 text-zinc-500">…</span> : null}
          <Link href={makeHref(totalPages)} className="btn-ghost btn-sm">
            {totalPages}
          </Link>
        </>
      ) : null}
      {page < totalPages ? (
        <Link href={makeHref(page + 1)} className="btn-outline btn-sm">
          Дараах →
        </Link>
      ) : null}
    </nav>
  );
}

/** Текстэн доторх мөрүүдийг хадгалан харуулах энгийн блок. */
export function PreLine({ text, className = "" }: { text: string | null | undefined; className?: string }) {
  if (!text) return null;
  return <p className={`text-sm leading-relaxed whitespace-pre-line text-zinc-200 ${className}`}>{text}</p>;
}
