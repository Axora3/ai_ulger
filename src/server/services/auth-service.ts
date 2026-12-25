import crypto from "node:crypto";
import type { Db } from "../db";
import { AppError } from "../errors";
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  hashToken,
  hmacHex,
  randomToken,
  safeEqual,
  sha256Hex,
  verifyPassword,
} from "../crypto";
import { generateTotpSecret, otpauthUri, verifyTotpStep } from "../totp";
import { isStaffRole } from "@/lib/permissions";
import { isValidEmail, normalizeEmail, normalizePhone } from "@/lib/normalize";
import { passwordPolicyError } from "@/lib/password-policy";
import { parseUserAgent, deviceNameFor } from "@/lib/user-agent";
import { BUSINESS, RUNTIME } from "@/lib/constants";
import { recordSecurityEvent } from "../audit";
import type { SendResult } from "../providers/email";

export type AuthMeta = { ipHash: string | null; userAgent: string };
export type AppRole = "SUPER_ADMIN" | "ADMIN" | "CONTENT_MANAGER" | "PAYMENT_MANAGER" | "SUPPORT_AGENT" | "ANALYST" | "USER";

export type ProfileRow = {
  id: string;
  email: string | null;
  email_lower: string | null;
  phone: string | null;
  password_hash: string;
  totp_secret_enc: string | null;
  name: string;
  avatar_url: string | null;
  role_code: AppRole;
  status: "ACTIVE" | "BLOCKED" | "DELETED";
  email_verified_at: string | null;
  phone_verified_at: string | null;
  totp_enabled_at: string | null;
  totp_last_step: string | number | null;
  referral_code: string | null;
  referred_by: string | null;
  deletion_requested_at: string | null;
  created_at: string;
};

export type PublicUser = {
  id: string;
  email: string | null;
  phone: string | null;
  name: string;
  avatarUrl: string | null;
  role: AppRole;
  emailVerified: boolean;
  phoneVerified: boolean;
  totpEnabled: boolean;
  referralCode: string | null;
  createdAt: string;
};

export function toPublicUser(p: ProfileRow): PublicUser {
  return {
    id: p.id,
    email: p.email,
    phone: p.phone,
    name: p.name,
    avatarUrl: p.avatar_url,
    role: p.role_code,
    emailVerified: Boolean(p.email_verified_at),
    phoneVerified: Boolean(p.phone_verified_at),
    totpEnabled: Boolean(p.totp_enabled_at),
    referralCode: p.referral_code,
    createdAt: p.created_at,
  };
}

export type DeviceRow = {
  id: string;
  user_id: string;
  name: string;
  browser: string;
  os: string;
  device_type: string;
  first_seen_at: string;
  last_active_at: string;
  revoked_at: string | null;
  created_at: string;
};

export function publicDevice(d: DeviceRow, currentDeviceId?: string | null) {
  return {
    id: d.id,
    name: d.name,
    browser: d.browser,
    os: d.os,
    deviceType: d.device_type,
    firstSeenAt: d.first_seen_at,
    lastActiveAt: d.last_active_at,
    isActive: !d.revoked_at,
    isCurrent: Boolean(currentDeviceId && d.id === currentDeviceId),
  };
}

function generateReferralCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 8; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

const DUMMY_HASH = "scrypt$16384$8$1$00000000000000000000000000000000$" + "00".repeat(64);

export async function registerUser(
  db: Db,
  input: { name: string; email?: string | null; phone?: string | null; password: string; referralCode?: string | null },
  meta: AuthMeta,
): Promise<PublicUser> {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) throw new AppError("VALIDATION_ERROR", 400, { field: "name" });
  const pwErr = passwordPolicyError(input.password);
  if (pwErr) throw new AppError(pwErr, 400);

  let email: string | null = null;
  let phone: string | null = null;
  if (input.email) {
    if (!isValidEmail(input.email)) throw new AppError("VALIDATION_ERROR", 400, { field: "email" });
    email = input.email.trim();
  }
  if (input.phone) {
    phone = normalizePhone(input.phone);
    if (!phone) throw new AppError("VALIDATION_ERROR", 400, { field: "phone" });
    // Бодит SMS provider байхгүй үед утасны дугаарыг баталгаажсан мэт бүртгэхгүй.
    throw new AppError("PHONE_VERIFICATION_REQUIRED", 400);
  }
  if (!email && !phone) throw new AppError("VALIDATION_ERROR", 400, { field: "email" });
  const emailLower = email ? normalizeEmail(email) : null;
  const passwordHash = await hashPassword(input.password);

  return db.transaction(async (tx) => {
    if (emailLower) {
      const exists = await tx.query("SELECT 1 FROM profiles WHERE email_lower = $1", [emailLower]);
      if (exists.rows.length > 0) throw new AppError("EMAIL_TAKEN", 409);
    }
    if (phone) {
      const exists = await tx.query("SELECT 1 FROM profiles WHERE phone = $1", [phone]);
      if (exists.rows.length > 0) throw new AppError("PHONE_TAKEN", 409);
    }

    let referrerId: string | null = null;
    const refCode = input.referralCode?.trim().toUpperCase();
    if (refCode) {
      const ref = await tx.query<{ id: string }>("SELECT id FROM profiles WHERE referral_code = $1 AND status = 'ACTIVE'", [refCode]);
      if (ref.rows.length > 0) referrerId = ref.rows[0].id;
    }

    let ownCode = generateReferralCode();
    for (let i = 0; i < 5; i++) {
      const clash = await tx.query("SELECT 1 FROM profiles WHERE referral_code = $1", [ownCode]);
      if (clash.rows.length === 0) break;
      ownCode = generateReferralCode();
    }

    const inserted = await tx.query<ProfileRow>(
      `INSERT INTO profiles(email, email_lower, phone, password_hash, name, role_code, referral_code, referred_by)
       VALUES ($1,$2,$3,$4,$5,'USER',$6,$7) RETURNING *`,
      [email, emailLower, phone, passwordHash, name, ownCode, referrerId],
    );
    const user = inserted.rows[0];
    await tx.query("INSERT INTO notification_preferences(user_id) VALUES ($1) ON CONFLICT DO NOTHING", [user.id]);
    if (referrerId) {
      await tx.query("INSERT INTO referrals(referrer_id, referred_user_id, code) VALUES ($1,$2,$3)", [referrerId, user.id, refCode]);
    }
    await recordSecurityEvent(tx, { userId: user.id, eventType: "ACCOUNT_REGISTERED", severity: "INFO", ipHash: meta.ipHash, userAgent: meta.userAgent });
    return toPublicUser(user);
  });
}

export async function verifyCredentials(
  db: Db,
  input: { identifier: string; password: string; totpCode?: string | null; meta: AuthMeta },
): Promise<{ user: ProfileRow; pendingToken?: string }> {
  const raw = input.identifier.trim();
  const emailLower = normalizeEmail(raw);
  const phone = normalizePhone(raw);
  const found = await db.query<ProfileRow>(
    `SELECT * FROM profiles WHERE email_lower = $1 OR ($2::text IS NOT NULL AND phone = $2) LIMIT 1`,
    [emailLower, phone],
  );
  const row = found.rows[0];
  const ok = await verifyPassword(input.password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) {
    await db.query(
      `INSERT INTO login_events(user_id, email_or_phone, success, failure_reason, ip_hash, user_agent) VALUES ($1,$2,false,'INVALID_CREDENTIALS',$3,$4)`,
      [row?.id ?? null, raw.slice(0, 120), input.meta.ipHash, input.meta.userAgent.slice(0, 300)],
    );
    throw new AppError("INVALID_CREDENTIALS", 401);
  }
  if (row.status === "BLOCKED") {
    await db.query(
      `INSERT INTO login_events(user_id, email_or_phone, success, failure_reason, ip_hash, user_agent) VALUES ($1,$2,false,'ACCOUNT_BLOCKED',$3,$4)`,
      [row.id, raw.slice(0, 120), input.meta.ipHash, input.meta.userAgent.slice(0, 300)],
    );
    throw new AppError("ACCOUNT_BLOCKED", 403);
  }
  if (row.status === "DELETED") throw new AppError("INVALID_CREDENTIALS", 401);

  if (isStaffRole(row.role_code)) {
    if (!row.totp_enabled_at || !row.totp_secret_enc) {
      // Админ 2FA-г тохируулаагүй бол session үүсэхгүй. Зөвхөн нууц үг зөв үед олгогдох
      // 10 минутын enroll token-оор /admin/security/enroll хуудсаар TOTP-ээ холбоно.
      throw new AppError("TOTP_NOT_ENROLLED", 403, { enrollToken: makePending2faToken(row.id) });
    }
    const pendingToken = makePending2faToken(row.id);
    if (!input.totpCode) {
      throw new AppError("TOTP_REQUIRED", 401, { pendingToken });
    }
    const secret = decryptSecret(row.totp_secret_enc);
    const { ok: totpOk, step } = verifyTotpStep(secret, input.totpCode);
    const lastStep = Number(row.totp_last_step ?? 0);
    if (!totpOk || step <= lastStep) {
      await recordSecurityEvent(db, { userId: row.id, eventType: "TOTP_FAILED", severity: "MEDIUM", ipHash: input.meta.ipHash, userAgent: input.meta.userAgent });
      throw new AppError("TOTP_INVALID", 401, { pendingToken });
    }
    await db.query("UPDATE profiles SET totp_last_step = $1 WHERE id = $2", [step, row.id]);
  }
  return { user: row };
}

export async function completeLogin(
  db: Db,
  input: { user: ProfileRow; deviceToken?: string | null; meta: AuthMeta },
): Promise<{ user: PublicUser; sessionToken: string; sessionId: string; deviceToken: string; deviceId: string }> {
  const ua = parseUserAgent(input.meta.userAgent);
  const now = new Date();
  const sessionToken = randomToken(32);
  const expiresAt = new Date(now.getTime() + RUNTIME.SESSION_DAYS * 86_400_000);

  return db.transaction(async (tx) => {
    // Нэг хэрэглэгчийн төхөөрөмжийн тоог зэрэг нэмэхээс хамгаалж мөрийг түгжинэ.
    await tx.query("SELECT id FROM profiles WHERE id = $1 FOR UPDATE", [input.user.id]);
    let device: DeviceRow | null = null;
    if (input.deviceToken) {
      const found = await tx.query<DeviceRow>(
        "SELECT * FROM user_devices WHERE credential_hash = $1 AND user_id = $2 AND revoked_at IS NULL",
        [hashToken(input.deviceToken), input.user.id],
      );
      device = found.rows[0] ?? null;
    }
    let deviceToken = input.deviceToken ?? "";
    if (!device) {
      const active = await tx.query<DeviceRow>(
        "SELECT * FROM user_devices WHERE user_id = $1 AND revoked_at IS NULL ORDER BY first_seen_at ASC",
        [input.user.id],
      );
      if (active.rows.length >= BUSINESS.MAX_DEVICES) {
        await tx.query(
          `INSERT INTO login_events(user_id, email_or_phone, success, failure_reason, ip_hash, user_agent) VALUES ($1,$2,false,'DEVICE_LIMIT',$3,$4)`,
          [input.user.id, input.user.email ?? input.user.phone, input.meta.ipHash, input.meta.userAgent.slice(0, 300)],
        );
        throw new AppError("DEVICE_LIMIT", 409, {
          devices: active.rows.map((d) => ({
            id: d.id, name: d.name, browser: d.browser, os: d.os, deviceType: d.device_type, lastActiveAt: d.last_active_at, firstSeenAt: d.first_seen_at,
          })),
        });
      }
      deviceToken = randomToken(32);
      const created = await tx.query<DeviceRow>(
        `INSERT INTO user_devices(user_id, credential_hash, name, browser, os, device_type, last_active_at)
         VALUES ($1,$2,$3,$4,$5,$6,now()) RETURNING *`,
        [input.user.id, hashToken(deviceToken), deviceNameFor(ua).slice(0, 60), ua.browser, ua.os, ua.deviceType],
      );
      device = created.rows[0];
    } else {
      deviceToken = input.deviceToken!;
      await tx.query("UPDATE user_devices SET last_active_at = now() WHERE id = $1", [device.id]);
    }

    const sess = await tx.query<{ id: string }>(
      `INSERT INTO user_sessions(user_id, device_id, token_hash, ip_hash, user_agent, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [input.user.id, device.id, hashToken(sessionToken), input.meta.ipHash, input.meta.userAgent.slice(0, 300), expiresAt],
    );
    await tx.query("UPDATE profiles SET last_login_at = now() WHERE id = $1", [input.user.id]);
    await tx.query(
      `INSERT INTO login_events(user_id, email_or_phone, device_id, success, ip_hash, user_agent) VALUES ($1,$2,$3,true,$4,$5)`,
      [input.user.id, input.user.email ?? input.user.phone, device.id, input.meta.ipHash, input.meta.userAgent.slice(0, 300)],
    );
    return { user: toPublicUser(input.user), sessionToken, sessionId: sess.rows[0].id, deviceToken, deviceId: device.id };
  });
}

/** Гурав дахь төхөөрөмжөөс нэвтрэх үед: нууц үг (+2FA) дахин шалгаад, сонгосон төхөөрөмжийг хасч шинийг холбоно. */
export async function replaceDeviceAndLogin(
  db: Db,
  input: { identifier: string; password: string; totpCode?: string | null; removeDeviceId: string; meta: AuthMeta },
): Promise<{ user: PublicUser; sessionToken: string; sessionId: string; deviceToken: string; deviceId: string }> {
  const { user } = await verifyCredentials(db, input);
  await db.transaction(async (tx) => {
    await tx.query("SELECT id FROM profiles WHERE id = $1 FOR UPDATE", [user.id]);
    const dev = await tx.query<DeviceRow>(
      "SELECT * FROM user_devices WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
      [input.removeDeviceId, user.id],
    );
    if (dev.rows.length === 0) throw new AppError("DEVICE_NOT_FOUND", 404);
    await revokeDeviceInTx(tx, user.id, input.removeDeviceId, "REPLACED_BY_USER");
    await recordSecurityEvent(tx, {
      userId: user.id, eventType: "DEVICE_REPLACED", severity: "INFO", ipHash: input.meta.ipHash, userAgent: input.meta.userAgent,
      meta: { removedDeviceId: input.removeDeviceId, removedName: dev.rows[0].name },
    });
  });
  return completeLogin(db, { user, meta: input.meta, deviceToken: null });
}

export async function validateSession(
  db: Db,
  sessionToken: string | null | undefined,
): Promise<{ user: ProfileRow; sessionId: string; deviceId: string | null } | null> {
  if (!sessionToken) return null;
  const res = await db.query<
    ProfileRow & { session_id: string; s_expires_at: string; s_revoked_at: string | null; s_last_seen_at: string; s_device_id: string | null; d_id: string | null; d_revoked_at: string | null }
  >(
    `SELECT p.id, p.email, p.email_lower, p.phone, p.name, p.avatar_url, p.role_code, p.status, p.email_verified_at, p.phone_verified_at,
            p.totp_enabled_at, p.totp_last_step, p.referral_code, p.referred_by, p.deletion_requested_at, p.created_at,
            p.totp_secret_enc, ''::text AS password_hash,
            s.id AS session_id, s.expires_at AS s_expires_at, s.revoked_at AS s_revoked_at, s.last_seen_at AS s_last_seen_at, s.device_id AS s_device_id,
            d.id AS d_id, d.revoked_at AS d_revoked_at
     FROM user_sessions s
     JOIN profiles p ON p.id = s.user_id
     LEFT JOIN user_devices d ON d.id = s.device_id
     WHERE s.token_hash = $1`,
    [hashToken(sessionToken)],
  );
  const r = res.rows[0];
  if (!r) return null;
  const now = Date.now();
  if (r.s_revoked_at || new Date(r.s_expires_at).getTime() <= now || r.status !== "ACTIVE") return null;
  // Төхөөрөмж хасагдсан эсвэл олдохгүй бол session хүчингүй болно.
  if (r.d_revoked_at || (r.s_device_id && !r.d_id)) {
    await db.query("UPDATE user_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [r.session_id]);
    return null;
  }
  if (now - new Date(r.s_last_seen_at).getTime() > 5 * 60_000) {
    await db.query("UPDATE user_sessions SET last_seen_at = now() WHERE id = $1", [r.session_id]);
    if (r.s_device_id) await db.query("UPDATE user_devices SET last_active_at = now() WHERE id = $1", [r.s_device_id]);
  }
  const user: ProfileRow = {
    id: r.id, email: r.email, email_lower: r.email_lower, phone: r.phone, name: r.name, avatar_url: r.avatar_url, role_code: r.role_code,
    status: r.status, email_verified_at: r.email_verified_at, phone_verified_at: r.phone_verified_at, totp_enabled_at: r.totp_enabled_at,
    totp_last_step: r.totp_last_step, referral_code: r.referral_code, referred_by: r.referred_by, deletion_requested_at: r.deletion_requested_at, created_at: r.created_at,
    password_hash: "", totp_secret_enc: r.totp_secret_enc ?? null,
  };
  return { user, sessionId: r.session_id, deviceId: r.s_device_id };
}

export async function revokeSessionByToken(db: Db, sessionToken: string | null | undefined): Promise<void> {
  if (!sessionToken) return;
  await db.query("UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [hashToken(sessionToken)]);
}

async function revokeDeviceInTx(tx: Db, userId: string, deviceId: string, reason: string): Promise<void> {
  await tx.query("UPDATE user_devices SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", [deviceId, userId]);
  await tx.query("UPDATE user_sessions SET revoked_at = now() WHERE device_id = $1 AND user_id = $2 AND revoked_at IS NULL", [deviceId, userId]);
  await tx.query(
    `UPDATE playback_sessions SET status = 'REVOKED', ended_at = now(), end_reason = $3
     WHERE device_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
    [deviceId, userId, reason],
  );
}

export async function revokeDevice(db: Db, userId: string, deviceId: string, reason = "USER_REMOVED"): Promise<void> {
  await db.transaction(async (tx) => {
    const dev = await tx.query("SELECT id FROM user_devices WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", [deviceId, userId]);
    if (dev.rows.length === 0) throw new AppError("DEVICE_NOT_FOUND", 404);
    await revokeDeviceInTx(tx, userId, deviceId, reason);
    await recordSecurityEvent(tx, { userId, eventType: "DEVICE_REVOKED", severity: "INFO", meta: { deviceId, reason } });
  });
}

export async function listDevices(db: Db, userId: string): Promise<DeviceRow[]> {
  const res = await db.query<DeviceRow>(
    "SELECT * FROM user_devices WHERE user_id = $1 AND revoked_at IS NULL ORDER BY first_seen_at ASC",
    [userId],
  );
  return res.rows;
}

export async function changePassword(db: Db, userId: string, currentSessionId: string, currentPassword: string, newPassword: string): Promise<void> {
  const pwErr = passwordPolicyError(newPassword);
  if (pwErr) throw new AppError(pwErr, 400);
  if (currentPassword === newPassword) throw new AppError("PASSWORD_SAME", 400);
  const res = await db.query<{ password_hash: string }>("SELECT password_hash FROM profiles WHERE id = $1", [userId]);
  if (res.rows.length === 0) throw new AppError("UNAUTHENTICATED", 401);
  if (!(await verifyPassword(currentPassword, res.rows[0].password_hash))) throw new AppError("CURRENT_PASSWORD_INVALID", 400);
  const hash = await hashPassword(newPassword);
  await db.transaction(async (tx) => {
    await tx.query("UPDATE profiles SET password_hash = $1, updated_at = now() WHERE id = $2", [hash, userId]);
    await tx.query("UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL", [userId, currentSessionId]);
    await recordSecurityEvent(tx, { userId, eventType: "PASSWORD_CHANGED", severity: "INFO" });
  });
}

// ───────────────────────── TOTP (Admin 2FA) ─────────────────────────
export async function beginTotpEnrollment(db: Db, userId: string): Promise<{ secret: string; otpauthUri: string }> {
  const res = await db.query<{ email: string | null; phone: string | null }>("SELECT email, phone FROM profiles WHERE id = $1", [userId]);
  if (res.rows.length === 0) throw new AppError("UNAUTHENTICATED", 401);
  const secret = generateTotpSecret();
  await db.query("UPDATE profiles SET totp_secret_enc = $1, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = $2", [encryptSecret(secret), userId]);
  return { secret, otpauthUri: otpauthUri(secret, res.rows[0].email ?? res.rows[0].phone ?? userId) };
}

export async function confirmTotpEnrollment(db: Db, userId: string, code: string): Promise<void> {
  const res = await db.query<{ totp_secret_enc: string | null }>("SELECT totp_secret_enc FROM profiles WHERE id = $1", [userId]);
  const enc = res.rows[0]?.totp_secret_enc;
  if (!enc) throw new AppError("TOTP_NOT_ENROLLED", 400);
  const secret = decryptSecret(enc);
  const { ok, step } = verifyTotpStep(secret, code);
  if (!ok) throw new AppError("TOTP_INVALID", 400);
  // Enroll баталгаажуулалтад ашигласан код нь зөвхөн энэ нэг удаагийн баталгаажуулалт тул
  // дараагийн login-д мөн адил код (ны өдрийн цонхонд) нэг удаа ашиглагдахыг зөвшөөрнө.
  // Дараагийн бүх оролдлогт replay хамгаалалт (step > totp_last_step) үйлчилнэ.
  await db.query("UPDATE profiles SET totp_enabled_at = now(), totp_last_step = $1, updated_at = now() WHERE id = $2", [Math.max(0, step - 1), userId]);
  await recordSecurityEvent(db, { userId, eventType: "TOTP_ENROLLED", severity: "INFO" });
}

export async function disableTotp(db: Db, userId: string): Promise<void> {
  await db.query("UPDATE profiles SET totp_enabled_at = NULL, totp_secret_enc = NULL, totp_last_step = NULL WHERE id = $1", [userId]);
  await db.query("UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
}

export async function verifyPasswordForUser(db: Db, userId: string, password: string): Promise<boolean> {
  const res = await db.query<{ password_hash: string }>("SELECT password_hash FROM profiles WHERE id = $1", [userId]);
  if (res.rows.length === 0) return false;
  return verifyPassword(password, res.rows[0].password_hash);
}

// ───────────────────────── Signed short-lived tokens ─────────────────────────
function signPayload(purpose: string, payload: string, ttlMs: number): string {
  const exp = Date.now() + ttlMs;
  const body = `${payload}:${exp}`;
  return `${body}:${hmacHex(purpose, body)}`;
}

function verifySignedPayload(purpose: string, token: string | null | undefined): string | null {
  if (!token) return null;
  const parts = token.split(":");
  if (parts.length !== 3) return null;
  const [payload, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Date.now()) return null;
  if (!safeEqual(sig, hmacHex(purpose, `${payload}:${expStr}`))) return null;
  return payload;
}

export function makePending2faToken(userId: string): string {
  return signPayload("2fa-pending", userId, 10 * 60_000);
}
export function verifyPending2faToken(token: string | null | undefined): string | null {
  return verifySignedPayload("2fa-pending", token);
}
export function makeReauthToken(userId: string): string {
  return signPayload("admin-reauth", userId, 15 * 60_000);
}
export function verifyReauthToken(userId: string, token: string | null | undefined): boolean {
  return verifySignedPayload("admin-reauth", token) === userId;
}

// ───────────────────────── Email verification & password reset ─────────────────────────
export async function createAuthToken(db: Db, userId: string, purpose: "EMAIL_VERIFY" | "PASSWORD_RESET" | "PHONE_VERIFY", ttlMs: number): Promise<string> {
  const token = randomToken(32);
  await db.query(
    "INSERT INTO auth_tokens(user_id, purpose, token_hash, expires_at) VALUES ($1,$2,$3,$4)",
    [userId, purpose, hashToken(token), new Date(Date.now() + ttlMs)],
  );
  return token;
}

export async function consumeAuthToken(db: Db, purpose: "EMAIL_VERIFY" | "PASSWORD_RESET" | "PHONE_VERIFY", token: string): Promise<string | null> {
  return db.transaction(async (tx) => {
    const res = await tx.query<{ id: string; user_id: string }>(
      "SELECT id, user_id FROM auth_tokens WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()",
      [hashToken(token), purpose],
    );
    if (res.rows.length === 0) return null;
    await tx.query("UPDATE auth_tokens SET used_at = now() WHERE id = $1", [res.rows[0].id]);
    return res.rows[0].user_id;
  });
}

export async function resetPasswordWithToken(db: Db, token: string, newPassword: string): Promise<boolean> {
  const pwErr = passwordPolicyError(newPassword);
  if (pwErr) throw new AppError(pwErr, 400);
  const userId = await consumeAuthToken(db, "PASSWORD_RESET", token);
  if (!userId) return false;
  const hash = await hashPassword(newPassword);
  await db.transaction(async (tx) => {
    await tx.query("UPDATE profiles SET password_hash = $1, updated_at = now() WHERE id = $2", [hash, userId]);
    await tx.query("UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
    await recordSecurityEvent(tx, { userId, eventType: "PASSWORD_RESET", severity: "INFO" });
  });
  return true;
}

export async function verifyEmailWithToken(db: Db, token: string): Promise<boolean> {
  const userId = await consumeAuthToken(db, "EMAIL_VERIFY", token);
  if (!userId) return false;
  await db.query("UPDATE profiles SET email_verified_at = now(), updated_at = now() WHERE id = $1", [userId]);
  return true;
}

export function emailSendResultMessage(r: SendResult): string {
  return r.status === "SENT" ? "Имэйл илгээгдлээ." : "Имэйл үйлчилгээ тохируулаагүй тул илгээгдээгүй.";
}

export function tokenDigest(token: string): string {
  return sha256Hex(token).slice(0, 12);
}
