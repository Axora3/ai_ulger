const TZ = "Asia/Ulaanbaatar";
const DAY_MS = 86_400_000;

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/**
 * Эрх сунгах дүрэм:
 *   new_expiry = max(current_expiry, approved_at) + purchased_duration
 * Хугацаа дуусаагүй бол үлдсэнд нэмнэ; дууссан бол approved_at-аас эхэлнэ.
 */
export function computeNewExpiry(currentExpiry: Date | null | undefined, approvedAt: Date, durationDays: number): Date {
  if (!Number.isInteger(durationDays) || durationDays <= 0) throw new Error("INVALID_DURATION");
  const now = approvedAt.getTime();
  const base = currentExpiry && currentExpiry.getTime() > now ? currentExpiry.getTime() : now;
  return new Date(base + durationDays * DAY_MS);
}

export function computeRefundedExpiry(
  entitlementExpiresAt: Date,
  entitlementStartsAt: Date,
  approvedAt: Date,
  refundedAt: Date,
  durationDays: number,
): Date {
  // Тухайн худалдан авалтаас өмнөх үлдэгдлийг л үлдээнэ.
  const prior = entitlementExpiresAt.getTime() - durationDays * DAY_MS;
  const floor = Math.max(entitlementStartsAt.getTime(), approvedAt.getTime());
  if (prior <= refundedAt.getTime()) return new Date(Math.max(refundedAt.getTime(), floor));
  return new Date(prior);
}

export function msRemaining(expiresAt: Date | string | number, now: Date = new Date()): number {
  const t = typeof expiresAt === "string" ? new Date(expiresAt).getTime() : typeof expiresAt === "number" ? expiresAt : expiresAt.getTime();
  return Math.max(0, t - now.getTime());
}

export function splitRemaining(expiresAt: Date | string | number, now: Date = new Date()): {
  expired: boolean;
  days: number;
  hours: number;
  totalMs: number;
} {
  const totalMs = msRemaining(expiresAt, now);
  return {
    expired: totalMs <= 0,
    days: Math.floor(totalMs / DAY_MS),
    hours: Math.floor((totalMs % DAY_MS) / 3_600_000),
    totalMs,
  };
}

export function formatUlaanbaatar(date: Date | string | null | undefined, withTime = true): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  const opts: Intl.DateTimeFormatOptions = withTime
    ? { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ }
    : { year: "numeric", month: "2-digit", day: "2-digit", timeZone: TZ };
  const parts = new Intl.DateTimeFormat("en-CA", opts).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const datePart = `${get("year")}.${get("month")}.${get("day")}`;
  return withTime ? `${datePart} ${get("hour")}:${get("minute")}` : datePart;
}

export function formatDuration(totalSeconds: number | null | undefined): string {
  if (!totalSeconds || totalSeconds <= 0) return "—";
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

export function formatMinutes(totalSeconds: number | null | undefined): string {
  if (!totalSeconds || totalSeconds <= 0) return "—";
  const m = Math.round(totalSeconds / 60);
  if (m >= 60) return `${Math.floor(m / 60)} цаг ${m % 60} мин`;
  return `${m} мин`;
}

export function formatClock(seconds: number): string {
  return formatDuration(Math.max(0, Math.floor(seconds)));
}
