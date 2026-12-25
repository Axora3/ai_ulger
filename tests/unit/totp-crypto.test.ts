import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { base32Decode, base32Encode, generateTotpSecret, otpauthUri, totpCode, verifyTotp, verifyTotpStep } from "@/server/totp";
import { hashPassword, verifyPassword, encryptSecret, decryptSecret, sha256Hex, safeEqual } from "@/server/crypto";
import { passwordPolicyError } from "@/lib/password-policy";

// RFC 6238 Appendix B (SHA-1) test vectors, secret "12345678901234567890" (ASCII) = base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("TOTP RFC 6238", () => {
  it("decodes base32 secret to RFC ASCII bytes", () => {
    expect(base32Decode(RFC_SECRET).toString("ascii")).toBe("12345678901234567890");
    expect(base32Encode(Buffer.from("12345678901234567890", "ascii"))).toBe(RFC_SECRET);
  });
  it("matches RFC 6238 SHA-1 vectors (last 6 digits)", () => {
    // 59s -> 94287082, 1111111109 -> 07081804, 1111111111 -> 14050471, 1234567890 -> 89005924, 2000000000 -> 69279037
    expect(totpCode(RFC_SECRET, 59_000)).toBe("287082");
    expect(totpCode(RFC_SECRET, 1_111_111_109_000)).toBe("081804");
    expect(totpCode(RFC_SECRET, 1_111_111_111_000)).toBe("050471");
    expect(totpCode(RFC_SECRET, 1_234_567_890_000)).toBe("005924");
    expect(totpCode(RFC_SECRET, 2_000_000_000_000)).toBe("279037");
  });
  it("verifies within +/-1 step window and rejects outside", () => {
    const t = 1_234_567_890_000;
    const code = totpCode(RFC_SECRET, t);
    expect(verifyTotp(RFC_SECRET, code, t)).toBe(true);
    expect(verifyTotp(RFC_SECRET, code, t + 30_000)).toBe(true);
    expect(verifyTotp(RFC_SECRET, code, t - 30_000)).toBe(true);
    expect(verifyTotp(RFC_SECRET, code, t + 90_000)).toBe(false);
    expect(verifyTotp(RFC_SECRET, "000000", t + 45_000)).toBe(false);
    expect(verifyTotp(RFC_SECRET, "abcdef", t)).toBe(false);
  });
  it("returns the matching time step for replay protection", () => {
    const t = 1_234_567_890_000;
    const step = Math.floor(t / 30_000);
    const res = verifyTotpStep(RFC_SECRET, totpCode(RFC_SECRET, t), t);
    expect(res).toEqual({ ok: true, step });
    // Дараагийн алхамд өмнөх код дахин хүчингүй (step <= lastStep).
    const next = verifyTotpStep(RFC_SECRET, totpCode(RFC_SECRET, t + 30_000), t + 30_000);
    expect(next.step).toBeGreaterThan(step);
  });
  it("generates 160-bit base32 secrets and otpauth URI", () => {
    const s = generateTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(s).length).toBe(20);
    const uri = otpauthUri(s, "admin@example.com");
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    expect(uri).toContain(`secret=${s}`);
    expect(uri).toContain("issuer=AI%20Ulger");
  });
});

describe("password hashing", () => {
  it("uses scrypt with random salt and verifies", async () => {
    const h1 = await hashPassword("CorrectHorse9");
    const h2 = await hashPassword("CorrectHorse9");
    expect(h1).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword("CorrectHorse9", h1)).toBe(true);
    expect(await verifyPassword("wrong", h1)).toBe(false);
    expect(await verifyPassword("CorrectHorse9", "garbage")).toBe(false);
  });
  it("password policy rejects weak and accepts strong", () => {
    expect(passwordPolicyError("short1")).toBeTruthy();
    expect(passwordPolicyError("alllettersonly")).toBeTruthy();
    expect(passwordPolicyError("12345678")).toBeTruthy();
    expect(passwordPolicyError("CorrectHorse9")).toBeNull();
  });
});

describe("secret encryption and helpers", () => {
  it("encrypts TOTP secret with authenticated encryption (random IV)", () => {
    const a = encryptSecret("JBSWY3DPEHPK3PXP");
    const b = encryptSecret("JBSWY3DPEHPK3PXP");
    expect(a).not.toBe(b);
    expect(a).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decryptSecret(a)).toBe("JBSWY3DPEHPK3PXP");
    const tampered = a.slice(0, -2) + (a.endsWith("AA") ? "BB" : "AA");
    expect(() => decryptSecret(tampered)).toThrow();
  });
  it("sha256 and timing-safe compare", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(crypto.randomUUID()).toMatch(/^[0-9a-f-]{36}$/);
  });
});
