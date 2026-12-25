import type { Db } from "./db";

export type NotificationType = "PAYMENT" | "NEW_MOVIE" | "EXPIRING_SOON" | "SYSTEM" | "SUPPORT" | "GIFT" | "REFERRAL" | "REFUND";

const PREF_FIELD: Partial<Record<NotificationType, "new_movies" | "expiring_soon" | "payment_updates" | "marketing">> = {
  PAYMENT: "payment_updates",
  REFUND: "payment_updates",
  EXPIRING_SOON: "expiring_soon",
  NEW_MOVIE: "new_movies",
};

export async function createNotification(
  db: Db,
  userId: string,
  input: { type: NotificationType; title: string; body?: string; link?: string | null; ignorePreferences?: boolean },
): Promise<void> {
  const prefField = PREF_FIELD[input.type];
  if (prefField) {
    const pref = await db.query<{ enabled: boolean }>(
      `SELECT ${prefField} AS enabled FROM notification_preferences WHERE user_id = $1`,
      [userId],
    );
    // Тохиргоо байхгүй бол default true (payment_updates, expiring_soon, new_movies).
    if (pref.rows.length > 0 && pref.rows[0].enabled === false) return;
  }
  await db.query(
    `INSERT INTO notifications(user_id, type, title, body, link) VALUES ($1,$2,$3,$4,$5)`,
    [userId, input.type, input.title.slice(0, 200), (input.body ?? "").slice(0, 1000), input.link ?? null],
  );
}
