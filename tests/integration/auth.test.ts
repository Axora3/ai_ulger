import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/server/db";
import { setupTestEnv, teardownTestEnv, createUser, createAdmin, testMeta, expectAppError, DEFAULT_PASSWORD, uniqueEmail } from "../helpers/fixtures";
import {
  beginTotpEnrollment,
  changePassword,
  completeLogin,
  confirmTotpEnrollment,
  consumeAuthToken,
  createAuthToken,
  listDevices,
  makePending2faToken,
  makeReauthToken,
  registerUser,
  replaceDeviceAndLogin,
  resetPasswordWithToken,
  revokeDevice,
  validateSession,
  verifyCredentials,
  verifyEmailWithToken,
  verifyPending2faToken,
  verifyReauthToken,
} from "@/server/services/auth-service";
import { totpCode } from "@/server/totp";

let db: Db;

beforeAll(async () => {
  db = await setupTestEnv();
});

afterAll(async () => {
  await teardownTestEnv();
});

describes();

function describes() {
  describe("Бүртгэл ба нэвтрэлт", () => {
    it("имэйлээр бүртгэж, зөв нууц үгээр нэвтэрч session үүсгэнэ", async () => {
      const email = uniqueEmail("login");
      const reg = await registerUser(db, { name: "Бат", email, password: DEFAULT_PASSWORD }, testMeta());
      expect(reg.email).toBe(email);
      expect(reg.role).toBe("USER");
      expect(reg.referralCode).toBeTruthy();

      const { user } = await verifyCredentials(db, { identifier: email.toUpperCase(), password: DEFAULT_PASSWORD, meta: testMeta() });
      const login = await completeLogin(db, { user, meta: testMeta() });
      expect(login.sessionToken.length).toBeGreaterThan(30);
      expect(login.deviceToken.length).toBeGreaterThan(30);
      const sess = await validateSession(db, login.sessionToken);
      expect(sess?.user.id).toBe(reg.id);
      expect(sess?.deviceId).toBe(login.deviceId);
    });

    it("буруу нууц үг INVALID_CREDENTIALS, давхар имэйл EMAIL_TAKEN, утас SMS-гүй тул PHONE_VERIFICATION_REQUIRED", async () => {
      const u = await createUser(db);
      await expectAppError(() => verifyCredentials(db, { identifier: u.email, password: "WrongPass999", meta: testMeta() }), "INVALID_CREDENTIALS");
      await expectAppError(() => registerUser(db, { name: "Хоёр", email: u.email, password: DEFAULT_PASSWORD }, testMeta()), "EMAIL_TAKEN");
      await expectAppError(() => registerUser(db, { name: "Утас", phone: "99112233", password: DEFAULT_PASSWORD }, testMeta()), "PHONE_VERIFICATION_REQUIRED");
      await expectAppError(() => registerUser(db, { name: "Сул", email: uniqueEmail(), password: "short" }, testMeta()), "PASSWORD_WEAK");
    });

    it("нэвтэрсэн session-ийг token-оор цуцалж чадна", async () => {
      const u = await createUser(db);
      const { user } = await verifyCredentials(db, { identifier: u.email, password: u.password, meta: testMeta() });
      const login = await completeLogin(db, { user, meta: testMeta() });
      await db.query("UPDATE user_sessions SET revoked_at = now() WHERE id = $1", [login.sessionId]);
      expect(await validateSession(db, login.sessionToken)).toBeNull();
    });
  });

  describe("Төхөөрөмжийн хязгаар (2) ба солих", () => {
    it("2 төхөөрөмж хүртэл нэвтрүүлж, 3 дахь нь DEVICE_LIMIT буцаана", async () => {
      const u = await createUser(db);
      const meta1 = testMeta("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36");
      const meta2 = testMeta("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1");
      const meta3 = testMeta("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Firefox/128.0");

      const v1 = await verifyCredentials(db, { identifier: u.email, password: u.password, meta: meta1 });
      const l1 = await completeLogin(db, { user: v1.user, meta: meta1 });
      const v2 = await verifyCredentials(db, { identifier: u.email, password: u.password, meta: meta2 });
      const l2 = await completeLogin(db, { user: v2.user, meta: meta2 });
      expect(l1.deviceId).not.toBe(l2.deviceId);
      expect((await listDevices(db, u.id)).length).toBe(2);

      const v3 = await verifyCredentials(db, { identifier: u.email, password: u.password, meta: meta3 });
      const err = await expectAppError(() => completeLogin(db, { user: v3.user, meta: meta3 }), "DEVICE_LIMIT");
      expect(err.status).toBe(409);
      expect(err.details.devices).toHaveLength(2);

      // Ижил device token-оор дахин нэвтэрвэл шинэ төхөөрөмж болохгүй.
      const again = await completeLogin(db, { user: v2.user, deviceToken: l2.deviceToken, meta: meta2 });
      expect(again.deviceId).toBe(l2.deviceId);
      expect((await listDevices(db, u.id)).length).toBe(2);
    });

    it("3 дахь төхөөрөмжөөс нэвтрэхийн тулд нууц үг (+2FA) дахин шалгаж нэг төхөөрөмжийг хасна", async () => {
      const u = await createUser(db);
      const v1 = await verifyCredentials(db, { identifier: u.email, password: u.password, meta: testMeta() });
      const l1 = await completeLogin(db, { user: v1.user, meta: testMeta("Mozilla/5.0 (Windows NT 10.0) Chrome/126.0") });
      const v2 = await verifyCredentials(db, { identifier: u.email, password: u.password, meta: testMeta() });
      const l2 = await completeLogin(db, { user: v2.user, meta: testMeta("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile Safari/604.1") });

      // Буруу нууц үгээр солих оролдлого бүтэхгүй.
      await expectAppError(
        () => replaceDeviceAndLogin(db, { identifier: u.email, password: "WrongPass999", removeDeviceId: l1.deviceId, meta: testMeta() }),
        "INVALID_CREDENTIALS",
      );
      expect((await listDevices(db, u.id)).length).toBe(2);

      const rep = await replaceDeviceAndLogin(db, {
        identifier: u.email, password: u.password, removeDeviceId: l1.deviceId,
        meta: testMeta("Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0"),
      });
      expect(rep.deviceId).not.toBe(l1.deviceId);
      expect(await validateSession(db, l1.sessionToken)).toBeNull();
      expect(await validateSession(db, l2.sessionToken)).not.toBeNull();
      expect(await validateSession(db, rep.sessionToken)).not.toBeNull();
      const devices = await listDevices(db, u.id);
      expect(devices.length).toBe(2);
      expect(devices.some((d) => d.id === l1.deviceId)).toBe(false);

      // Байхгүй төхөөрөмж солихыг оролдвол DEVICE_NOT_FOUND.
      await expectAppError(
        () => replaceDeviceAndLogin(db, { identifier: u.email, password: u.password, removeDeviceId: l1.deviceId, meta: testMeta() }),
        "DEVICE_NOT_FOUND",
      );
    });

    it("төхөөрөмжийг хасахад session хүчингүй болно", async () => {
      const u = await createUser(db);
      const v1 = await verifyCredentials(db, { identifier: u.email, password: u.password, meta: testMeta() });
      const l1 = await completeLogin(db, { user: v1.user, meta: testMeta() });
      await revokeDevice(db, u.id, l1.deviceId);
      expect(await validateSession(db, l1.sessionToken)).toBeNull();
      expect((await listDevices(db, u.id)).length).toBe(0);
    });
  });

  describe("Админ 2FA (TOTP) ба reauth", () => {
    it("2FA-гүй админ нэвтрэхэд TOTP_NOT_ENROLLED + enrollToken; enroll → confirm → логин → replay хориг", async () => {
      const admin = await createAdmin(db, "SUPER_ADMIN");
      const err = await expectAppError(() => verifyCredentials(db, { identifier: admin.email, password: admin.password, meta: testMeta() }), "TOTP_NOT_ENROLLED");
      expect(err.status).toBe(403);
      const enrollToken: string = err.details.enrollToken;
      expect(verifyPending2faToken(enrollToken)).toBe(admin.id);

      const { secret, otpauthUri } = await beginTotpEnrollment(db, admin.id);
      expect(otpauthUri).toContain("otpauth://totp/");
      expect(otpauthUri).toContain(encodeURIComponent("AI Ulger"));
      const code = totpCode(secret);
      await confirmTotpEnrollment(db, admin.id, code);

      // Кодгүй логин → TOTP_REQUIRED
      await expectAppError(() => verifyCredentials(db, { identifier: admin.email, password: admin.password, meta: testMeta() }), "TOTP_REQUIRED");
      // Буруу код → TOTP_INVALID
      await expectAppError(() => verifyCredentials(db, { identifier: admin.email, password: admin.password, totpCode: "000000", meta: testMeta() }), "TOTP_INVALID");
      // Зөв код → амжилттай
      const okLogin = await verifyCredentials(db, { identifier: admin.email, password: admin.password, totpCode: code, meta: testMeta() });
      expect(okLogin.user.id).toBe(admin.id);
      const login = await completeLogin(db, { user: okLogin.user, meta: testMeta() });
      expect(login.user.role).toBe("SUPER_ADMIN");
      // Ижил код дахин (replay) → TOTP_INVALID
      await expectAppError(() => verifyCredentials(db, { identifier: admin.email, password: admin.password, totpCode: code, meta: testMeta() }), "TOTP_INVALID");
    });

    it("2FA-тай админы 3 дахь төхөөрөмжийг солиход мөн TOTP код шаардана", async () => {
      const admin = await createAdmin(db, "ADMIN");
      const { secret } = await beginTotpEnrollment(db, admin.id);
      await confirmTotpEnrollment(db, admin.id, totpCode(secret));
      // Enroll-ийн код нэг удаа login-д ашиглагдана; дараагийн алхамд шинэ код.
      const fresh = () => totpCode(secret, Date.now() + 30_000);
      const v1 = await verifyCredentials(db, { identifier: admin.email, password: admin.password, totpCode: totpCode(secret), meta: testMeta() });
      const l1 = await completeLogin(db, { user: v1.user, meta: testMeta("Mozilla/5.0 (Windows NT 10.0) Chrome/126.0") });
      const v2 = await verifyCredentials(db, { identifier: admin.email, password: admin.password, totpCode: fresh(), meta: testMeta() });
      const l2 = await completeLogin(db, { user: v2.user, meta: testMeta("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile Safari/604.1") });

      // 3 дахь төхөөрөмж: TOTP кодгүй солих оролдлого → TOTP_REQUIRED
      await db.query("UPDATE profiles SET totp_last_step = NULL WHERE id = $1", [admin.id]);
      await expectAppError(
        () => replaceDeviceAndLogin(db, { identifier: admin.email, password: admin.password, removeDeviceId: l1.deviceId, meta: testMeta() }),
        "TOTP_REQUIRED",
      );
      const rep = await replaceDeviceAndLogin(db, {
        identifier: admin.email, password: admin.password, totpCode: fresh(), removeDeviceId: l1.deviceId,
        meta: testMeta("Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0"),
      });
      expect(rep.deviceId).not.toBe(l1.deviceId);
      expect(await validateSession(db, l2.sessionToken)).not.toBeNull();
    });

    it("reauth болон pending 2FA token нь userId-д уягдсан, хуурамчаар үүсгэх боломжгүй", () => {
      const t = makeReauthToken("user-a");
      expect(verifyReauthToken("user-a", t)).toBe(true);
      expect(verifyReauthToken("user-b", t)).toBe(false);
      expect(verifyReauthToken("user-a", t + "x")).toBe(false);
      expect(verifyReauthToken("user-a", null)).toBe(false);
      const p = makePending2faToken("user-a");
      expect(verifyPending2faToken(p)).toBe("user-a");
      expect(verifyPending2faToken(p.replace(/^user-a/, "user-b"))).toBeNull();
    });
  });

  describe("Нууц үг солих, мартсан нууц үг, имэйл баталгаажуулалт", () => {
    it("нууц үг солиход бусад session цуцлагдана", async () => {
      const u = await createUser(db);
      const v1 = await verifyCredentials(db, { identifier: u.email, password: u.password, meta: testMeta() });
      const l1 = await completeLogin(db, { user: v1.user, meta: testMeta("Mozilla/5.0 (Windows NT 10.0) Chrome/126.0") });
      await db.query("UPDATE profiles SET totp_last_step = NULL WHERE id = $1", [u.id]).catch(() => undefined);
      const v2 = await verifyCredentials(db, { identifier: u.email, password: u.password, meta: testMeta() });
      const l2 = await completeLogin(db, { user: v2.user, deviceToken: l1.deviceToken, meta: testMeta("Mozilla/5.0 (Windows NT 10.0) Chrome/126.0") });

      await expectAppError(() => changePassword(db, u.id, l2.sessionId, "WrongOld123", "NewPass2026!"), "CURRENT_PASSWORD_INVALID");
      await expectAppError(() => changePassword(db, u.id, l2.sessionId, u.password, u.password), "PASSWORD_SAME");
      await changePassword(db, u.id, l2.sessionId, u.password, "NewPass2026!");
      expect(await validateSession(db, l1.sessionToken)).toBeNull();
      expect(await validateSession(db, l2.sessionToken)).not.toBeNull();
      await verifyCredentials(db, { identifier: u.email, password: "NewPass2026!", meta: testMeta() });
    });

    it("reset token нэг удаагийн; имэйл баталгаажуулалтын token нэг удаагийн", async () => {
      const u = await createUser(db);
      const reset = await createAuthToken(db, u.id, "PASSWORD_RESET", 15 * 60_000);
      expect(await resetPasswordWithToken(db, reset, "ResetPass2026!")).toBe(true);
      expect(await resetPasswordWithToken(db, reset, "ResetPass2027!")).toBe(false);
      expect(await consumeAuthToken(db, "PASSWORD_RESET", reset)).toBeNull();
      await verifyCredentials(db, { identifier: u.email, password: "ResetPass2026!", meta: testMeta() });

      const verifyTok = await createAuthToken(db, u.id, "EMAIL_VERIFY", 24 * 3600_000);
      expect(await verifyEmailWithToken(db, verifyTok)).toBe(true);
      expect(await verifyEmailWithToken(db, verifyTok)).toBe(false);
      const row = await db.query<{ email_verified_at: string | null }>("SELECT email_verified_at FROM profiles WHERE id = $1", [u.id]);
      expect(row.rows[0].email_verified_at).toBeTruthy();
    });
  });
}
