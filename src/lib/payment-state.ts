export const ORDER_STATUSES = [
  "CREATED",
  "AWAITING_PAYMENT",
  "SUBMITTED",
  "UNDER_REVIEW",
  "APPROVED",
  "REJECTED",
  "EXPIRED",
  "CANCELLED",
  "REFUND_REQUESTED",
  "REFUND_APPROVED",
  "REFUND_REJECTED",
  "REFUNDED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Төлбөрийн state machine — зөвшөөрөгдсөн шилжилтүүд. */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  CREATED: ["AWAITING_PAYMENT", "CANCELLED", "EXPIRED"],
  AWAITING_PAYMENT: ["SUBMITTED", "CANCELLED", "EXPIRED"],
  SUBMITTED: ["UNDER_REVIEW", "APPROVED", "REJECTED"],
  UNDER_REVIEW: ["APPROVED", "REJECTED"],
  APPROVED: ["REFUND_REQUESTED"],
  REJECTED: [],
  EXPIRED: [],
  CANCELLED: [],
  REFUND_REQUESTED: ["REFUND_APPROVED", "REFUND_REJECTED"],
  REFUND_APPROVED: ["REFUNDED"],
  REFUND_REJECTED: ["REFUND_REQUESTED"],
  REFUNDED: [],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = TRANSITIONS[from as OrderStatus];
  return Boolean(allowed && allowed.includes(to as OrderStatus));
}

export function assertTransition(from: string, to: string): void {
  if (!canTransition(from, to)) {
    throw new Error(`INVALID_PAYMENT_TRANSITION:${from}->${to}`);
  }
}

export function isAwaitingActionStatus(status: string): boolean {
  return status === "SUBMITTED" || status === "UNDER_REVIEW";
}

export function isTerminalStatus(status: string): boolean {
  return ["REJECTED", "EXPIRED", "CANCELLED", "REFUNDED"].includes(status);
}

/** Refund хүсэлт гаргах боломжтой эсэх (зөвхөн төлөв дээр суурилсан; контент үзсэн эсэхийг backend тусад нь шалгана). */
export function canRequestRefundStatus(status: string): boolean {
  return status === "APPROVED" || status === "REFUND_REJECTED";
}

export const REFUND_STATUSES = ["REQUESTED", "APPROVED", "REJECTED", "REFUNDED"] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export function refundTransition(current: RefundStatus, next: RefundStatus): boolean {
  const map: Record<RefundStatus, RefundStatus[]> = {
    REQUESTED: ["APPROVED", "REJECTED", "REFUNDED"],
    APPROVED: ["REFUNDED"],
    REJECTED: [],
    REFUNDED: [],
  };
  return map[current].includes(next);
}
