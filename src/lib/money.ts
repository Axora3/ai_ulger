import { BUSINESS } from "./constants";

/** Мөнгөн дүнг integer MNT-ээр форматлана: 3900 → "3,900₮" */
export function formatMnt(amount: number): string {
  const sign = amount < 0 ? "-" : "";
  return `${sign}${Math.abs(Math.round(amount)).toLocaleString("en-US")}₮`;
}

export type CouponLike = {
  discount_type: "PERCENT" | "FIXED";
  discount_value: number;
};

/**
 * Захиалгын дүнг зөвхөн server-side тооцно. Хямдрал нь үнээс хэтрэхгүй.
 * Бүх утга integer MNT.
 */
export function calculateOrderTotals(unitPriceMnt: number, coupon?: CouponLike | null): {
  amountMnt: number;
  discountMnt: number;
  totalMnt: number;
} {
  if (!Number.isInteger(unitPriceMnt) || unitPriceMnt < 0) {
    throw new Error("INVALID_PRICE");
  }
  let discountMnt = 0;
  if (coupon) {
    if (coupon.discount_type === "PERCENT") {
      if (coupon.discount_value <= 0 || coupon.discount_value > 100) throw new Error("INVALID_COUPON");
      discountMnt = Math.round((unitPriceMnt * coupon.discount_value) / 100);
    } else {
      if (coupon.discount_value <= 0) throw new Error("INVALID_COUPON");
      discountMnt = Math.min(unitPriceMnt, Math.round(coupon.discount_value));
    }
  }
  discountMnt = Math.min(unitPriceMnt, Math.max(0, discountMnt));
  return { amountMnt: unitPriceMnt, discountMnt, totalMnt: unitPriceMnt - discountMnt };
}

export function defaultSingleMoviePrice(): number {
  return BUSINESS.SINGLE_MOVIE_PRICE_MNT;
}

export function defaultPremiumPrice(): number {
  return BUSINESS.PREMIUM_PRICE_MNT;
}
