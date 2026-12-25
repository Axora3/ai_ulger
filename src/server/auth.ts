import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { COOKIES, RUNTIME } from "@/lib/constants";
import { hasPermission, isStaffRole, type Permission } from "@/lib/permissions";
import { AppError } from "./errors";
import { getDb } from "./db";
import {
  validateSession,
  verifyPending2faToken,
  verifyReauthToken,
  type ProfileRow,
} from "./services/auth-service";

export type AuthContext = {
  user: ProfileRow;
  sessionId: string;
  deviceId: string;
  sessionToken: string;
};

const secureCookies = () => process.env.APP_ENV === "production";

export async function currentAuth(): Promise<AuthContext | null> {
  const jar = await cookies();
  const token = jar.get(COOKIES.SESSION)?.value;
  if (!token) return null;
  const db = await getDb();
  const res = await validateSession(db, token);
  if (!res || !res.deviceId) return null;
  return { user: res.user, sessionId: res.sessionId, deviceId: res.deviceId, sessionToken: token };
}

export async function requireUser(): Promise<AuthContext> {
  const auth = await currentAuth();
  if (!auth) throw new AppError("UNAUTHENTICATED", 401);
  return auth;
}

export async function requirePermission(permission: Permission): Promise<AuthContext> {
  const auth = await requireUser();
  if (!isStaffRole(auth.user.role_code) || !hasPermission(auth.user.role_code, permission)) {
    throw new AppError("FORBIDDEN", 403, { permission });
  }
  return auth;
}

export async function requireStaff(): Promise<AuthContext> {
  const auth = await requireUser();
  if (!isStaffRole(auth.user.role_code)) throw new AppError("FORBIDDEN", 403);
  return auth;
}

/** Мэдрэмтгий админ үйлдэлд сүүлийн 15 минутын дотор нууц үг + 2FA-аар дахин баталгаажуулсан байхыг шаардана. */
export async function requireReauth(auth: AuthContext): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIES.ADMIN_REAUTH)?.value;
  if (!verifyReauthToken(auth.user.id, token)) throw new AppError("REAUTH_REQUIRED", 401);
}

/** Enroll token-оос хэрэглэгчийг баталгаажуулна (зөвхөн нууц үг зөв үед олгогдсон, 10 мин хүчинтэй). */
export async function userFromEnrollToken(token: string | null | undefined): Promise<ProfileRow> {
  const userId = verifyPending2faToken(token);
  if (!userId) throw new AppError("TOTP_REQUIRED", 401);
  const db = await getDb();
  const res = await db.query<ProfileRow>("SELECT * FROM profiles WHERE id = $1 AND status = 'ACTIVE'", [userId]);
  if (res.rows.length === 0) throw new AppError("UNAUTHENTICATED", 401);
  return res.rows[0];
}

export function setSessionCookies(res: NextResponse, tokens: { sessionToken: string; deviceToken: string }): void {
  res.cookies.set(COOKIES.SESSION, tokens.sessionToken, {
    httpOnly: true, sameSite: "lax", secure: secureCookies(), path: "/", maxAge: RUNTIME.SESSION_DAYS * 86_400,
  });
  res.cookies.set(COOKIES.DEVICE, tokens.deviceToken, {
    httpOnly: true, sameSite: "lax", secure: secureCookies(), path: "/", maxAge: 400 * 86_400,
  });
}

export function clearSessionCookies(res: NextResponse): void {
  res.cookies.set(COOKIES.SESSION, "", { httpOnly: true, sameSite: "lax", secure: secureCookies(), path: "/", maxAge: 0 });
  res.cookies.set(COOKIES.ADMIN_REAUTH, "", { httpOnly: true, sameSite: "lax", secure: secureCookies(), path: "/", maxAge: 0 });
  // ulger_device cookie-г үлдээнэ: хэрэглэгч дахин нэвтрэхэд ижил төхөөрөмж гэж танигдана.
}

export function setReauthCookie(res: NextResponse, token: string): void {
  res.cookies.set(COOKIES.ADMIN_REAUTH, token, {
    httpOnly: true, sameSite: "lax", secure: secureCookies(), path: "/", maxAge: 15 * 60,
  });
}
