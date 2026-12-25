import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { afterEach } from "vitest";
import type { Db } from "@/server/db";
import { setupTestEnv, teardownTestEnv, createUser, expectAppError, DEFAULT_PASSWORD } from "../helpers/fixtures";
import { hasPermission, permissionsForRole, PERMISSIONS, ROLE_PERMISSIONS, isStaffRole, type Permission } from "@/lib/permissions";
import { normalizeStreamPath } from "@/server/stream";
import { getStreamObject } from "@/server/stream";
import { resolveObjectPath, putObject, detectImageMime } from "@/server/storage";
import { buildCsv, buildXlsx, sanitizeCsvValue, escapeCsvCell } from "@/server/export";
import { updateAdminUser, updateStaffRole } from "@/server/services/admin-service";
import { enforceRateLimit } from "@/server/http";
import { resetRateLimit } from "@/server/rate-limit";
import { hashToken, hashPassword, verifyPassword, safeEqual, randomToken } from "@/server/crypto";
import { validateSession } from "@/server/services/auth-service";

let db: Db;

beforeAll(async () => {
  db = await setupTestEnv();
});

afterAll(async () => {
  await teardownTestEnv();
});

afterEach(() => {
  delete process.env.STORAGE_PROVIDER;
  resetRateLimit();
});

describe("RBAC permission matrix", () => {
  it("SUPER_ADMIN бүх permission-тэй; бусад роль зөвхөн өөрийн жагсаалтаар шалгагдана", () => {
    const all = Object.keys(PERMISSIONS) as Permission[];
    for (const p of all) expect(hasPermission("SUPER_ADMIN", p)).toBe(true);
    for (const p of all) expect(hasPermission("USER", p)).toBe(false);
    for (const p of all) expect(hasPermission("UNKNOWN_ROLE", p)).toBe(false);
    for (const p of all) expect(hasPermission(null, p)).toBe(false);
  });

  it("ADMIN нь roles.manage, settings.manage, backups.manage-гүй; CONTENT_MANAGER төлбөр/хэрэглэгч/тохиргоо хоригтой", () => {
    expect(hasPermission("ADMIN", "payments.review")).toBe(true);
    expect(hasPermission("ADMIN", "roles.manage")).toBe(false);
    expect(hasPermission("ADMIN", "settings.manage")).toBe(false);
    expect(hasPermission("ADMIN", "backups.manage")).toBe(false);

    expect(hasPermission("CONTENT_MANAGER", "movies.write")).toBe(true);
    expect(hasPermission("CONTENT_MANAGER", "payments.review")).toBe(false);
    expect(hasPermission("CONTENT_MANAGER", "payments.read")).toBe(false);
    expect(hasPermission("CONTENT_MANAGER", "refunds.review")).toBe(false);
    expect(hasPermission("CONTENT_MANAGER", "users.write")).toBe(false);
    expect(hasPermission("CONTENT_MANAGER", "settings.manage")).toBe(false);
    expect(hasPermission("CONTENT_MANAGER", "roles.manage")).toBe(false);
    expect(hasPermission("CONTENT_MANAGER", "audit.view")).toBe(false);
    expect(hasPermission("CONTENT_MANAGER", "backups.manage")).toBe(false);
  });

  it("PAYMENT_MANAGER, SUPPORT_AGENT, ANALYST нь зөвхөн хязгаарлагдсан эрхтэй", () => {
    expect(hasPermission("PAYMENT_MANAGER", "payments.review")).toBe(true);
    expect(hasPermission("PAYMENT_MANAGER", "refunds.review")).toBe(true);
    expect(hasPermission("PAYMENT_MANAGER", "plans.manage")).toBe(true);
    expect(hasPermission("PAYMENT_MANAGER", "movies.write")).toBe(false);
    expect(hasPermission("PAYMENT_MANAGER", "users.write")).toBe(false);
    expect(hasPermission("PAYMENT_MANAGER", "settings.manage")).toBe(false);
    expect(hasPermission("PAYMENT_MANAGER", "roles.manage")).toBe(false);
    expect(hasPermission("PAYMENT_MANAGER", "backups.manage")).toBe(false);

    expect(hasPermission("SUPPORT_AGENT", "support.manage")).toBe(true);
    expect(hasPermission("SUPPORT_AGENT", "devices.manage")).toBe(true);
    expect(hasPermission("SUPPORT_AGENT", "refunds.review")).toBe(false);
    expect(hasPermission("SUPPORT_AGENT", "payments.review")).toBe(false);
    expect(hasPermission("SUPPORT_AGENT", "movies.write")).toBe(false);
    expect(hasPermission("SUPPORT_AGENT", "settings.manage")).toBe(false);

    expect(hasPermission("ANALYST", "reports.view")).toBe(true);
    expect(hasPermission("ANALYST", "reports.export")).toBe(true);
    const analystWrite = permissionsForRole("ANALYST").filter((p) => p.endsWith(".write") || p === "payments.review" || p === "refunds.review" || p === "settings.manage");
    expect(analystWrite).toEqual([]);
  });

  it("бүх staff роль USER-ийн эрхгүй; USER нь staff биш", () => {
    for (const role of Object.keys(ROLE_PERMISSIONS)) {
      expect(isStaffRole(role)).toBe(role !== "USER");
    }
  });

  it("сүүлийн SUPER_ADMIN-ыг блоклох/бууруулах болон өөрийн эрхээ өөрчлөх боломжгүй", async () => {
    const super1 = await createUser(db, { role: "SUPER_ADMIN" });
    const super2 = await createUser(db, { role: "SUPER_ADMIN" });
    const adminActor = { id: super1.id, role: "SUPER_ADMIN" };
    // super1 → super2-ыг ADMIN болгоно (2 super байгаа тул зөвшөөрөгдөнө)
    await updateStaffRole(db, adminActor, super2.id, "ADMIN");
    // Одоо super1 бол цорын ганц SUPER_ADMIN. super2 (ADMIN) → super1-ийг бууруулах оролдлого
    await expectAppError(() => updateStaffRole(db, { id: super2.id, role: "ADMIN" }, super1.id, "ADMIN"), "LAST_SUPER_ADMIN");
    await expectAppError(() => updateAdminUser(db, { id: super2.id, role: "ADMIN" }, super1.id, { role: "USER" }), "LAST_SUPER_ADMIN");
    await expectAppError(() => updateAdminUser(db, { id: super2.id, role: "ADMIN" }, super1.id, { status: "BLOCKED" }), "LAST_SUPER_ADMIN");
    // Өөрийн эрхээ бууруулах/блоклох → FORBIDDEN
    await expectAppError(() => updateStaffRole(db, adminActor, super1.id, "ADMIN"), "FORBIDDEN");
    await expectAppError(() => updateAdminUser(db, adminActor, super1.id, { status: "BLOCKED" }), "FORBIDDEN");
    // Хүчингүй роль → VALIDATION_ERROR
    await expectAppError(() => updateStaffRole(db, adminActor, super2.id, "GOD"), "VALIDATION_ERROR");
    // Эрх нь хэвээр
    const row = await db.query<{ role_code: string; status: string }>("SELECT role_code, status FROM profiles WHERE id = $1", [super1.id]);
    expect(row.rows[0]).toEqual({ role_code: "SUPER_ADMIN", status: "ACTIVE" });
  });
});

describe("Path traversal ба файлын аюулгүй байдал", () => {
  const traversalKeys = [
    "../etc/passwd", "private/../../etc/passwd", "private/../README.md", "public/../private/receipts/x.png",
    "/etc/passwd", "C:\\Windows\\win.ini", "private\\hls\\x", "private//double", "private/./x", "./private/x",
    "", "private/\0/x", "data/db", "private", "tmp", "node_modules/x", "backups/a.json.gz", ".env.local",
  ];
  it.each(traversalKeys)("resolveObjectPath(%j) татгалзана", (key) => {
    expect(() => resolveObjectPath(key)).toThrow();
  });

  it("зөв namespace-ийн түлхүүр л storage root дотор шийдэгдэнэ; R2 горимд NOT_CONFIGURED", async () => {
    const p = resolveObjectPath("private/receipts/abc/test.png");
    expect(p.startsWith(process.env.STORAGE_DIR!)).toBe(true);
    await expect(putObject("private/../../escape.txt", Buffer.from("x"))).rejects.toThrow();
    process.env.STORAGE_PROVIDER = "r2";
    expect(() => resolveObjectPath("private/hls/a/master.m3u8")).toThrow(/R2|NOT_CONFIGURED/i);
  });

  it("stream зам нь зөвхөн allowlist-д багтсан хэлбэрийг хүлээнэ; бусад нь INVALID_PATH", async () => {
    const payloads: string[][] = [
      [".."], ["../master.m3u8"], ["master.m3u8/../../x"], ["%2e%2e", "master.m3u8"], ["v360", "%2e%2e%2fmaster.m3u8"],
      ["v360/../../master.m3u8"], ["v360\\index.m3u8"], ["master.m3u8%00.ts"], ["master.m3u8."], ["v360", "seg_000.ts."],
      ["v360", "seg_000.ts/"], ["subs", "mn.vtt%00"], ["subs", "..%2fmn.vtt"], ["v1080", "playlist.m3u8"], ["v720", "init.mp4"],
      ["private", "hls", "x", "master.m3u8"], ["v360", "SEG_000.ts"], ["subs", "mn.VTT"], ["subs", "mn.vtt", "x"], ["v0360", "index.m3u8"],
      ["master.m3u8 "], [" master.m3u8"], ["v360", "seg_000.ts "], ["v360", "seg_1000.ts"], [""], ["v360", ""],
    ];
    for (const parts of payloads) expect(normalizeStreamPath(parts), JSON.stringify(parts)).toBeNull();
    // Зөв хэлбэрүүд
    expect(normalizeStreamPath(["master.m3u8"])).toBe("master.m3u8");
    expect(normalizeStreamPath(["v1080", "seg_999.ts"])).toBe("v1080/seg_999.ts");
    expect(normalizeStreamPath(["subs", "mn.vtt"])).toBe("subs/mn.vtt");
    expect(normalizeStreamPath(["subs", "en-US.vtt"])).toBe("subs/en-US.vtt");
    // Хүчингүй токентой бол зам зөв байсан ч INVALID_TOKEN
    expect(await getStreamObject("ps1.fake.fake.fake.9999999999999.deadbeef", ["master.m3u8"])).toBe("INVALID_TOKEN");
    expect(await getStreamObject("", ["master.m3u8"])).toBe("INVALID_TOKEN");
    // Зам буруу бол токен шалгахаас өмнө INVALID_PATH
    expect(await getStreamObject("garbage", ["../master.m3u8"])).toBe("INVALID_PATH");
  });

  it("баримтын зурагт зөвхөн JPEG/PNG/WebP; SVG/HTML/PDF-ийг хүлээнэ гэж худлаа хэлэхгүй", () => {
    expect(detectImageMime(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"))).toBeNull();
    expect(detectImageMime(Buffer.from("<!doctype html><script>alert(1)</script>"))).toBeNull();
    expect(detectImageMime(Buffer.from("%PDF-1.7\n...."))).toBeNull();
    expect(detectImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("image/jpeg");
    expect(detectImageMime(Buffer.from("short"))).toBeNull();
  });
});

describe("CSV / XLSX formula injection", () => {
  const dangerous = ["=1+1", "+SUM(A1:A9)", "-2+3", "@SUM(A1)", "\t=cmd", "\r=cmd", "=cmd|' /C calc'!A0", "=HYPERLINK(\"http://evil\")"];

  it("бүх аюултай угтварыг apostrophe-ээр neutralize хийнэ", () => {
    for (const v of dangerous) {
      const s = sanitizeCsvValue(v);
      expect(s.startsWith("'")).toBe(true);
      const escaped = escapeCsvCell(v);
      expect(escaped.startsWith("'") || escaped.startsWith("\"'")).toBe(true);
    }
    expect(sanitizeCsvValue("Энгийн")).toBe("Энгийн");
    // CSV-д сөрөг тоо хүртэл apostrophe-той текст болно (Excel-д томьёо гэж уншигдахгүй);
    // XLSX-д тоон утга хэвээр хадгалагдана (доор шалгана).
    expect(sanitizeCsvValue(-123)).toBe("'-123");
  });

  it("CSV болон XLSX дотор аюултай утга текст болж хадгалагдана", async () => {
    const cols = [{ key: "name", header: "Нэр" }, { key: "note", header: "Тэмдэглэл" }, { key: "amount", header: "Дүн" }];
    const rows = [{ name: dangerous[6], note: "a,b\"c\nd", amount: 3900 }];
    const csv = buildCsv(cols, rows);
    expect(csv).toContain("'=cmd|' /C calc'!A0");
    const buf = await buildXlsx("Orders", cols, rows);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    const cell = ws.getCell("A2");
    expect(cell.value).toBe("'=cmd|' /C calc'!A0");
    expect(cell.type).not.toBe(ExcelJS.ValueType.Formula);
    expect(ws.getCell("A2").formula).toBeUndefined();
    expect(ws.getCell("C2").value).toBe(3900);
  });
});

describe("Session, token, hash ба rate limit", () => {
  it("session token нь өндөр энтропитой, зөвхөн hash хадгалагдана; хуурамч токен хүчингүй", async () => {
    const t1 = randomToken(32);
    const t2 = randomToken(32);
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(43);
    expect(hashToken(t1)).not.toBe(t1);
    expect(hashToken(t1)).toHaveLength(64);
    expect(await validateSession(db, t1)).toBeNull();
    expect(await validateSession(db, "")).toBeNull();
    expect(await validateSession(db, null)).toBeNull();
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });

  it("scrypt hash нь давслагдсан: ижил нууц үг өөр hash үүсгэж, зөвхөн зөв нууц үгээр баталгаажна", async () => {
    const p = DEFAULT_PASSWORD;
    const h1 = await hashPassword(p);
    const h2 = await hashPassword(p);
    expect(h1).not.toBe(h2);
    expect(h1.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword(p, h1)).toBe(true);
    expect(await verifyPassword(p, h2)).toBe(true);
    expect(await verifyPassword("WrongPass1", h1)).toBe(false);
    expect(await verifyPassword(p, "scrypt$bad$format")).toBe(false);
    expect(await verifyPassword(p, "")).toBe(false);
  });

  it("rate limit хэтэрсэн үед RATE_LIMITED (429)", () => {
    for (let i = 0; i < 3; i++) enforceRateLimit("test-key", 3, 60_000);
    expect(() => enforceRateLimit("test-key", 3, 60_000)).toThrow(/RATE_LIMITED/);
    resetRateLimit("test-key");
    expect(() => enforceRateLimit("test-key", 3, 60_000)).not.toThrow();
  });
});
