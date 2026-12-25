export const APP_NAME = "AI Үлгэр";
export const APP_WORDMARK = "AI ҮЛГЭР";
export const APP_TAGLINE = "Хязгааргүй төсөөлөл. Шинэ ертөнц.";

/** Business-rule locked defaults (owner approval required to change). */
export const BUSINESS = {
  SINGLE_MOVIE_PRICE_MNT: 3900,
  PREMIUM_PRICE_MNT: 7900,
  DURATION_DAYS: 30,
  MAX_DEVICES: 2,
  MAX_CONCURRENT_STREAMS: 1,
} as const;

/** Technical runtime constants. */
export const RUNTIME = {
  SESSION_DAYS: 30,
  PLAYBACK_LEASE_SECONDS: 45,
  HEARTBEAT_INTERVAL_SECONDS: 15,
  PLAYBACK_TOKEN_TTL_SECONDS: 120,
  ORDER_PAYMENT_WINDOW_HOURS: 48,
  MAX_RECEIPT_BYTES: 5 * 1024 * 1024,
  MAX_AVATAR_BYTES: 2 * 1024 * 1024,
  MAX_VIDEO_BYTES: 8 * 1024 * 1024 * 1024,
  PROGRESS_SAVE_MIN_INTERVAL_SECONDS: 10,
} as const;

export const COOKIES = {
  SESSION: "ulger_session",
  DEVICE: "ulger_device",
  PENDING_DEVICE: "ulger_pending_device",
  PENDING_2FA: "ulger_2fa_pending",
  REFERRAL: "ulger_ref",
  ADMIN_REAUTH: "ulger_admin_reauth",
} as const;

export const BANK_SETTINGS_KEY = "bank_account";
export const SITE_SETTINGS_KEY = "site";

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  CREATED: "Үүсгэсэн",
  AWAITING_PAYMENT: "Төлбөр хүлээж байна",
  SUBMITTED: "Илгээсэн",
  UNDER_REVIEW: "Шалгаж байна",
  APPROVED: "Баталгаажсан",
  REJECTED: "Татгалзсан",
  EXPIRED: "Хугацаа дууссан",
  CANCELLED: "Цуцалсан",
  REFUND_REQUESTED: "Буцаалт хүссэн",
  REFUND_APPROVED: "Буцаалт зөвшөөрсөн",
  REFUND_REJECTED: "Буцаалт татгалзсан",
  REFUNDED: "Буцаасан",
};

export const CONTENT_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Ноорог",
  PUBLISHED: "Нийтэлсэн",
  HIDDEN: "Нуусан",
  ARCHIVED: "Архивласан",
};

export const JOB_STATE_LABELS: Record<string, string> = {
  QUEUED: "Дараалалд",
  UPLOADING: "Хуулж байна",
  VALIDATING: "Шалгаж байна",
  PROCESSING: "Боловсруулж байна",
  PACKAGING: "Багцаж байна",
  VERIFYING: "Баталгаажуулж байна",
  READY: "Бэлэн",
  FAILED: "Амжилтгүй",
  CANCELLED: "Цуцалсан",
};

export const TICKET_STATUS_LABELS: Record<string, string> = {
  OPEN: "Нээлттэй",
  IN_PROGRESS: "Хариуцаж байна",
  WAITING_FOR_USER: "Хэрэглэгчийн хариу хүлээж байна",
  RESOLVED: "Шийдвэрлэсэн",
  CLOSED: "Хаасан",
};

export const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Ерөнхий админ",
  ADMIN: "Админ",
  CONTENT_MANAGER: "Контент менежер",
  PAYMENT_MANAGER: "Төлбөрийн менежер",
  SUPPORT_AGENT: "Дэмжлэгийн ажилтан",
  ANALYST: "Шинжээч",
  USER: "Хэрэглэгч",
};

export const ADMIN_ROLES = [
  "SUPER_ADMIN",
  "ADMIN",
  "CONTENT_MANAGER",
  "PAYMENT_MANAGER",
  "SUPPORT_AGENT",
  "ANALYST",
] as const;
