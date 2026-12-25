import { describe, expect, it } from "vitest";
import { decideAccess, getMovieLabel, isEntitlementActive } from "@/lib/access";
import { canRequestRefundStatus, canTransition, isTerminalStatus } from "@/lib/payment-state";

const now = new Date("2026-06-01T00:00:00Z");
const movie = { id: "m1", status: "PUBLISHED", access_type: "PAID" as const, premium_included: true, type: "MOVIE" as const, is_coming_soon: false, price_mnt: 3900 };
const ent = (over: Partial<{ id: string; type: "MOVIE" | "PREMIUM"; movie_id: string | null; starts_at: string; expires_at: string; revoked_at: string | null }>) => ({
  id: "e1", type: "MOVIE" as const, movie_id: "m1", starts_at: "2026-05-01T00:00:00Z", expires_at: "2026-07-01T00:00:00Z", revoked_at: null, ...over,
});

describe("decideAccess", () => {
  it("denies unpublished and coming soon content even with entitlements", () => {
    expect(decideAccess({ movie: { ...movie, status: "DRAFT" }, entitlements: [ent({})], now })).toMatchObject({ canWatch: false, reason: "NOT_PUBLISHED" });
    expect(decideAccess({ movie: { ...movie, is_coming_soon: true }, entitlements: [ent({})], now })).toMatchObject({ canWatch: false, reason: "COMING_SOON" });
  });
  it("allows free movie without entitlement", () => {
    expect(decideAccess({ movie: { ...movie, access_type: "FREE" }, entitlements: [], now })).toMatchObject({ canWatch: true, reason: "FREE", source: "free" });
  });
  it("allows free episode of paid series without entitlement", () => {
    expect(decideAccess({ movie: { ...movie, id: "s1", type: "SERIES" }, episode: { is_free: true }, entitlements: [], now })).toMatchObject({ canWatch: true, reason: "FREE_EPISODE" });
    expect(decideAccess({ movie: { ...movie, id: "s1", type: "SERIES" }, episode: { is_free: false }, entitlements: [], now })).toMatchObject({ canWatch: false, reason: "PAYMENT_REQUIRED" });
  });
  it("requires payment when no active entitlement", () => {
    expect(decideAccess({ movie, entitlements: [], now })).toMatchObject({ canWatch: false, reason: "PAYMENT_REQUIRED", source: null });
  });
  it("ignores expired, future, revoked entitlements", () => {
    const bad = [
      ent({ id: "expired", expires_at: "2026-05-31T23:59:59Z" }),
      ent({ id: "future", starts_at: "2026-06-02T00:00:00Z", expires_at: "2026-07-02T00:00:00Z" }),
      ent({ id: "revoked", revoked_at: "2026-05-15T00:00:00Z" }),
    ];
    expect(decideAccess({ movie, entitlements: bad, now })).toMatchObject({ canWatch: false, reason: "PAYMENT_REQUIRED", entitlementIds: [] });
  });
  it("allows with active single movie entitlement and reports its id", () => {
    const d = decideAccess({ movie, entitlements: [ent({ id: "movie-ent" })], now });
    expect(d).toMatchObject({ canWatch: true, reason: "MOVIE_ENTITLEMENT", source: "movie" });
    expect(d.entitlementIds).toEqual(["movie-ent"]);
  });
  it("allows with PREMIUM entitlement only when premium_included", () => {
    const premium = ent({ id: "prem", type: "PREMIUM", movie_id: null });
    expect(decideAccess({ movie, entitlements: [premium], now })).toMatchObject({ canWatch: true, reason: "PREMIUM", source: "premium" });
    expect(decideAccess({ movie: { ...movie, premium_included: false }, entitlements: [premium], now })).toMatchObject({ canWatch: false, reason: "PAYMENT_REQUIRED" });
  });
  it("does not treat another movie's entitlement as access", () => {
    expect(decideAccess({ movie, entitlements: [ent({ movie_id: "other" })], now })).toMatchObject({ canWatch: false, reason: "PAYMENT_REQUIRED" });
  });
  it("isEntitlementActive boundary: starts_at inclusive, expires_at exclusive", () => {
    expect(isEntitlementActive({ type: "MOVIE", movie_id: "m1", starts_at: now.toISOString(), expires_at: new Date(now.getTime() + 1000).toISOString() }, now)).toBe(true);
    expect(isEntitlementActive({ type: "MOVIE", movie_id: "m1", starts_at: "2026-05-01T00:00:00Z", expires_at: now.toISOString() }, now)).toBe(false);
  });
  it("getMovieLabel reflects state", () => {
    expect(getMovieLabel(movie, [], now).label).toBe("PRICE");
    expect(getMovieLabel(movie, [ent({})], now).label).toBe("PURCHASED");
    expect(getMovieLabel(movie, [{ ...ent({}), expires_at: "2026-01-01T00:00:00Z" }], now).label).toBe("EXPIRED");
    expect(getMovieLabel({ ...movie, is_coming_soon: true }, [], now).label).toBe("COMING_SOON");
  });
});

describe("payment state machine", () => {
  it("allows the normal approval path only", () => {
    expect(canTransition("AWAITING_PAYMENT", "SUBMITTED")).toBe(true);
    expect(canTransition("SUBMITTED", "UNDER_REVIEW")).toBe(true);
    expect(canTransition("UNDER_REVIEW", "APPROVED")).toBe(true);
    expect(canTransition("APPROVED", "REFUND_REQUESTED")).toBe(true);
    expect(canTransition("REFUND_REQUESTED", "REFUND_APPROVED")).toBe(true);
    expect(canTransition("REFUND_APPROVED", "REFUNDED")).toBe(true);
  });
  it("blocks illegal jumps and transitions out of terminal states", () => {
    expect(canTransition("AWAITING_PAYMENT", "APPROVED")).toBe(false);
    expect(canTransition("APPROVED", "AWAITING_PAYMENT")).toBe(false);
    expect(canTransition("REJECTED", "APPROVED")).toBe(false);
    expect(canTransition("EXPIRED", "APPROVED")).toBe(false);
    expect(canTransition("REFUNDED", "REFUND_REQUESTED")).toBe(false);
    expect(isTerminalStatus("REFUNDED")).toBe(true);
    expect(isTerminalStatus("APPROVED")).toBe(false);
  });
  it("allows refund request only after approval (or after a rejected refund request)", () => {
    expect(canRequestRefundStatus("APPROVED")).toBe(true);
    expect(canRequestRefundStatus("REFUND_REJECTED")).toBe(true);
    expect(canRequestRefundStatus("AWAITING_PAYMENT")).toBe(false);
    expect(canRequestRefundStatus("SUBMITTED")).toBe(false);
    expect(canRequestRefundStatus("REFUND_REQUESTED")).toBe(false);
    expect(canRequestRefundStatus("REFUNDED")).toBe(false);
  });
});
