import { formatMnt } from "./money";

export type EntitlementLike = {
  id?: string;
  type: "MOVIE" | "PREMIUM";
  movie_id: string | null;
  starts_at: string | Date;
  expires_at: string | Date;
  revoked_at?: string | Date | null;
};

export type MovieAccessLike = {
  id?: string;
  status: string;
  access_type: "FREE" | "PAID";
  premium_included: boolean;
  type: "MOVIE" | "SERIES";
  is_coming_soon: boolean;
  price_mnt: number;
};

export type EpisodeAccessLike = { is_free: boolean } | null | undefined;

export type AccessReason =
  | "FREE"
  | "FREE_EPISODE"
  | "MOVIE_ENTITLEMENT"
  | "PREMIUM"
  | "PAYMENT_REQUIRED"
  | "COMING_SOON"
  | "NOT_PUBLISHED";

export type AccessDecision = {
  canWatch: boolean;
  reason: AccessReason;
  source: "free" | "movie" | "premium" | null;
  /** Тухайн хандалтад үндэслэл болсон идэвхтэй эрхүүд (paid playback бүртгэлд). */
  entitlementIds: string[];
};

function toTime(v: string | Date): number {
  return typeof v === "string" ? new Date(v).getTime() : v.getTime();
}

export function isEntitlementActive(e: EntitlementLike, now: Date): boolean {
  if (e.revoked_at) return false;
  return toTime(e.starts_at) <= now.getTime() && toTime(e.expires_at) > now.getTime();
}

/**
 * Контентыг үзэх эрхийн шийдвэр. Server-side authorization-ийн цорын ганц эх сурвалж.
 * Frontend-д энэ шийдвэрийг давхар тооцохгүй — backend үр дүнг л харуулна.
 */
export function decideAccess(input: {
  movie: MovieAccessLike;
  episode?: EpisodeAccessLike;
  entitlements: EntitlementLike[];
  now: Date;
}): AccessDecision {
  const { movie, episode, entitlements, now } = input;
  if (movie.status !== "PUBLISHED") return { canWatch: false, reason: "NOT_PUBLISHED", source: null, entitlementIds: [] };
  if (movie.is_coming_soon) return { canWatch: false, reason: "COMING_SOON", source: null, entitlementIds: [] };

  const active = entitlements.filter((e) => isEntitlementActive(e, now));

  if (movie.type === "SERIES" && episode?.is_free) {
    return { canWatch: true, reason: "FREE_EPISODE", source: "free", entitlementIds: [] };
  }
  if (movie.access_type === "FREE") {
    return { canWatch: true, reason: "FREE", source: "free", entitlementIds: [] };
  }

  const movieEnts = active.filter((e) => e.type === "MOVIE" && e.movie_id === movie.id);
  const premiumEnts = movie.premium_included ? active.filter((e) => e.type === "PREMIUM" && e.movie_id === null) : [];
  const entitlementIds = [...new Set([...movieEnts, ...premiumEnts].map((e) => e.id).filter((x): x is string => Boolean(x)))];

  if (movieEnts.length > 0) return { canWatch: true, reason: "MOVIE_ENTITLEMENT", source: "movie", entitlementIds };
  if (premiumEnts.length > 0) return { canWatch: true, reason: "PREMIUM", source: "premium", entitlementIds };
  return { canWatch: false, reason: "PAYMENT_REQUIRED", source: null, entitlementIds: [] };
}

export type AccessLabel = "FREE" | "PURCHASED" | "PREMIUM" | "PRICE" | "COMING_SOON" | "EXPIRED";

export function getMovieLabel(movie: MovieAccessLike, entitlements: EntitlementLike[], now: Date): { label: AccessLabel; text: string } {
  if (movie.is_coming_soon) return { label: "COMING_SOON", text: "Тун удахгүй" };
  if (movie.access_type === "FREE") return { label: "FREE", text: "Үнэгүй" };
  const active = entitlements.filter((e) => isEntitlementActive(e, now));
  if (active.some((e) => e.type === "PREMIUM" && movie.premium_included)) return { label: "PREMIUM", text: "PREMIUM" };
  const movieEnts = entitlements.filter((e) => e.type === "MOVIE" && e.movie_id === movie.id && !e.revoked_at);
  if (movieEnts.some((e) => isEntitlementActive(e, now))) return { label: "PURCHASED", text: "Худалдаж авсан" };
  if (movieEnts.length > 0) return { label: "EXPIRED", text: "Эрх дууссан" };
  return { label: "PRICE", text: formatMnt(movie.price_mnt) };
}
