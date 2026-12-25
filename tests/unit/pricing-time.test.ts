import { describe, expect, it } from "vitest";
import { calculateOrderTotals, formatMnt } from "@/lib/money";
import { addDays, computeNewExpiry, computeRefundedExpiry, splitRemaining, formatUlaanbaatar } from "@/lib/time";
import { BUSINESS } from "@/lib/constants";

describe("locked business pricing", () => {
  it("single movie is 3,900 MNT and PREMIUM is 7,900 MNT for 30 days in constants", () => {
    expect(BUSINESS.SINGLE_MOVIE_PRICE_MNT).toBe(3900);
    expect(BUSINESS.PREMIUM_PRICE_MNT).toBe(7900);
    expect(BUSINESS.DURATION_DAYS).toBe(30);
    expect(BUSINESS.MAX_DEVICES).toBe(2);
    expect(BUSINESS.MAX_CONCURRENT_STREAMS).toBe(1);
  });

  it("formats MNT as integer with thousands separator", () => {
    expect(formatMnt(3900)).toBe("3,900₮");
    expect(formatMnt(7900)).toBe("7,900₮");
  });
});

describe("calculateOrderTotals", () => {
  it("returns full price without coupon", () => {
    expect(calculateOrderTotals(3900)).toEqual({ amountMnt: 3900, discountMnt: 0, totalMnt: 3900 });
    expect(calculateOrderTotals(7900, null)).toEqual({ amountMnt: 7900, discountMnt: 0, totalMnt: 7900 });
  });
  it("applies percent coupon with rounding", () => {
    expect(calculateOrderTotals(7900, { discount_type: "PERCENT", discount_value: 10 })).toEqual({ amountMnt: 7900, discountMnt: 790, totalMnt: 7110 });
    expect(calculateOrderTotals(3900, { discount_type: "PERCENT", discount_value: 33 })).toEqual({ amountMnt: 3900, discountMnt: 1287, totalMnt: 2613 });
    expect(calculateOrderTotals(3900, { discount_type: "PERCENT", discount_value: 100 })).toEqual({ amountMnt: 3900, discountMnt: 3900, totalMnt: 0 });
  });
  it("applies fixed coupon and never goes negative", () => {
    expect(calculateOrderTotals(3900, { discount_type: "FIXED", discount_value: 1000 })).toEqual({ amountMnt: 3900, discountMnt: 1000, totalMnt: 2900 });
    expect(calculateOrderTotals(3900, { discount_type: "FIXED", discount_value: 999999 })).toEqual({ amountMnt: 3900, discountMnt: 3900, totalMnt: 0 });
  });
  it("rejects invalid coupons and prices", () => {
    expect(() => calculateOrderTotals(3900, { discount_type: "PERCENT", discount_value: 0 })).toThrow("INVALID_COUPON");
    expect(() => calculateOrderTotals(3900, { discount_type: "PERCENT", discount_value: 101 })).toThrow("INVALID_COUPON");
    expect(() => calculateOrderTotals(3900, { discount_type: "FIXED", discount_value: -5 })).toThrow("INVALID_COUPON");
    expect(() => calculateOrderTotals(-1)).toThrow("INVALID_PRICE");
    expect(() => calculateOrderTotals(39.5)).toThrow("INVALID_PRICE");
  });
});

describe("renewal expiry rule: max(current_expiry, approved_at) + duration", () => {
  const approvedAt = new Date("2026-01-01T00:00:00Z");
  it("starts from approval time when no prior entitlement", () => {
    expect(computeNewExpiry(null, approvedAt, 30).toISOString()).toBe(addDays(approvedAt, 30).toISOString());
  });
  it("starts from approval time when prior entitlement already expired", () => {
    const expired = addDays(approvedAt, -5);
    expect(computeNewExpiry(expired, approvedAt, 30).toISOString()).toBe(addDays(approvedAt, 30).toISOString());
  });
  it("extends from current expiry when still active", () => {
    const cur = addDays(approvedAt, 10);
    expect(computeNewExpiry(cur, approvedAt, 30).toISOString()).toBe(addDays(cur, 30).toISOString());
  });
  it("rejects non-positive / non-integer durations", () => {
    expect(() => computeNewExpiry(null, approvedAt, 0)).toThrow("INVALID_DURATION");
    expect(() => computeNewExpiry(null, approvedAt, -1)).toThrow("INVALID_DURATION");
    expect(() => computeNewExpiry(null, approvedAt, 1.5)).toThrow("INVALID_DURATION");
  });
});

describe("splitRemaining", () => {
  it("splits days and hours and clamps expired to zero", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const r = splitRemaining(addDays(now, 2).getTime() + 5 * 3600_000, now);
    expect(r.expired).toBe(false);
    expect(r.days).toBe(2);
    expect(r.hours).toBe(5);
    expect(splitRemaining(addDays(now, -1), now)).toMatchObject({ expired: true, days: 0, hours: 0 });
  });
});

describe("computeRefundedExpiry helper", () => {
  it("returns the earlier of prior expiry or refund time", () => {
    const approved = new Date("2026-01-01T00:00:00Z");
    const start = approved;
    const expiry = addDays(approved, 30);
    const refundAt = addDays(approved, 5);
    // prior = start; prior <= refundAt => refund time
    expect(computeRefundedExpiry(expiry, start, approved, refundAt, 30).toISOString()).toBe(refundAt.toISOString());
  });
});

describe("Ulaanbaatar formatting", () => {
  it("formats UTC into Asia/Ulaanbaatar local date", () => {
    expect(formatUlaanbaatar(new Date("2026-01-01T20:30:00Z"), true)).toBe("2026.01.02 04:30");
  });
});
