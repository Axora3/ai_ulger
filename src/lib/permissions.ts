/** RBAC permission matrix — backend API бүр эдгээр permission-ийг шалгана. */
export const PERMISSIONS = {
  "dashboard.view": "Хяналтын самбар харах",
  "movies.read": "Кино жагсаалт харах",
  "movies.write": "Кино нэмэх/засах/устгах",
  "episodes.write": "Анги, сезон удирдах",
  "genres.write": "Төрөл удирдах",
  "media.upload": "Видео upload хийх",
  "media.process": "Боловсруулалтын ажил удирдах",
  "users.read": "Хэрэглэгч харах",
  "users.write": "Хэрэглэгч блоклох, эрх олгох",
  "devices.manage": "Төхөөрөмж цуцлах",
  "payments.read": "Төлбөр харах",
  "payments.review": "Төлбөр батлах/татгалзах",
  "refunds.review": "Буцаалт шийдвэрлэх",
  "plans.manage": "Багц, үнэ удирдах",
  "coupons.manage": "Хямдралын код удирдах",
  "gifts.manage": "Бэлгийн эрх удирдах",
  "referrals.manage": "Referral урамшуулал удирдах",
  "banners.manage": "Banner удирдах",
  "comments.moderate": "Сэтгэгдэл модерацлах",
  "support.manage": "Support ticket хариуцах",
  "notifications.send": "Мэдэгдэл илгээх",
  "reports.view": "Тайлан, статистик харах",
  "reports.export": "Тайлан татах",
  "roles.manage": "Role, ажилтны эрх удирдах",
  "audit.view": "Audit log харах",
  "security.view": "Аюулгүй байдлын мэдээлэл харах",
  "backups.manage": "Нөөцлөлт удирдах",
  "settings.manage": "Системийн тохиргоо өөрчлөх",
  "system.view": "Системийн төлөв харах",
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const ROLE_PERMISSIONS: Record<string, Permission[]> = {
  SUPER_ADMIN: Object.keys(PERMISSIONS) as Permission[],
  ADMIN: (Object.keys(PERMISSIONS) as Permission[]).filter(
    (p) => !["roles.manage", "settings.manage", "backups.manage"].includes(p),
  ),
  CONTENT_MANAGER: [
    "dashboard.view", "movies.read", "movies.write", "episodes.write", "genres.write",
    "media.upload", "media.process", "banners.manage", "comments.moderate", "reports.view",
  ],
  PAYMENT_MANAGER: [
    "dashboard.view", "payments.read", "payments.review", "refunds.review", "plans.manage",
    "coupons.manage", "gifts.manage", "referrals.manage", "reports.view", "reports.export", "users.read",
  ],
  SUPPORT_AGENT: [
    "dashboard.view", "users.read", "devices.manage", "support.manage", "comments.moderate",
    "payments.read", "notifications.send", "movies.read",
  ],
  ANALYST: [
    "dashboard.view", "reports.view", "reports.export", "movies.read", "payments.read", "users.read",
  ],
  USER: [],
};

export type StaffRole = Exclude<keyof typeof ROLE_PERMISSIONS, "USER">;

export const STAFF_ROLES: StaffRole[] = [
  "SUPER_ADMIN", "ADMIN", "CONTENT_MANAGER", "PAYMENT_MANAGER", "SUPPORT_AGENT", "ANALYST",
];

export function isStaffRole(role: string | null | undefined): role is StaffRole {
  return Boolean(role && (STAFF_ROLES as string[]).includes(role));
}

export function permissionsForRole(role: string | null | undefined): Permission[] {
  return ROLE_PERMISSIONS[role ?? "USER"] ?? [];
}

export function hasPermission(role: string | null | undefined, permission: Permission): boolean {
  return permissionsForRole(role).includes(permission);
}
