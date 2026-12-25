import { describe, expect, it } from "vitest";
import { normalizeSearch, isValidEmail, isValidPhone, normalizePhone, searchVariants } from "@/lib/normalize";
import { parseUserAgent, deviceNameFor } from "@/lib/user-agent";
import { normalizeStreamPath, listAllowedStreamPatterns } from "@/server/stream";
import { sanitizeCsvValue, escapeCsvCell, buildCsv, buildXlsx, exportFileName } from "@/server/export";
import { looksLikeVideoContainer, videoExtFor } from "@/server/services/admin-service";

describe("Mongolian search normalization", () => {
  it("lowercases and trims", () => {
    expect(normalizeSearch("  Сарны ОХИН ")).toBe("сарны охин");
    expect(normalizeSearch(null)).toBe("");
  });
  it("normalizes ё→е and й→и and creates matching variants", () => {
    expect(normalizeSearch("Ёртөнцийн Ёроол")).toBe("ертөнцийн ероол".replace("й", "и"));
    expect(searchVariants("сарны охин")).toEqual(["сарны охин"]);
    const yo = searchVariants("ёр");
    expect(yo).toContain("ёр");
    expect(yo).toContain("ер");
    expect(searchVariants("ер")).toContain("ёр");
  });
  it("validates emails and Mongolian phone numbers", () => {
    expect(isValidEmail("User@Example.COM")).toBe(true);
    expect(isValidEmail("not-an-email")).toBe(false);
    expect(isValidEmail("a@b")).toBe(false);
    expect(normalizePhone("+976 9911-2233")).toBe("+97699112233");
    expect(normalizePhone("99112233")).toBe("+97699112233");
    // Зөвхөн Монголын (+976) дугаарыг хүлээнэ; гадаад дугаар null.
    expect(normalizePhone("008899112233")).toBeNull();
    expect(normalizePhone("0097699112233")).toBe("+97699112233");
    expect(normalizePhone("12345")).toBeNull();
    expect(isValidPhone("99112233")).toBe(true);
    expect(isValidPhone("12345")).toBe(false);
  });
});

describe("user agent parsing", () => {
  it("detects device name, browser, OS and type", () => {
    const ua = parseUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36");
    expect(ua.browser).toBe("Chrome");
    expect(ua.os).toContain("Windows");
    expect(ua.deviceType).toBe("desktop");
    expect(deviceNameFor(ua)).toContain("Windows");
    const ios = parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1");
    expect(ios.os).toBe("iOS");
    expect(ios.deviceType).toBe("mobile");
    expect(ios.browser).toBe("Safari");
  });
});

describe("stream path allowlist", () => {
  const ok = [
    ["master.m3u8"],
    ["v360", "index.m3u8"],
    ["v720", "index.m3u8"],
    ["v1080", "seg_000.ts"],
    ["v480", "seg_012.ts"],
    ["subs", "mn.vtt"],
  ];
  it.each(ok)("accepts %j", (...parts) => {
    expect(normalizeStreamPath(parts)).not.toBeNull();
  });
  const bad: string[][] = [
    [], ["playlist.m3u8"], ["master.m3u8", "x"], ["v999", "index.m3u8"], ["v360", "index.m3u8", "extra"],
    ["v360", "seg_00.ts"], ["v360", "seg_0000.ts"], ["v360", "seg_000.tsx"], ["v360", "../master.m3u8"],
    ["..", "master.m3u8"], ["v360", ".."], ["subs", "mn.vtt.exe"], ["subs", "../mn.vtt"], ["subs", "MN.vtt"],
    ["v360", "seg_000.ts%00"], ["v360\\..\\v480", "index.m3u8"], ["/master.m3u8"], ["master.m3u8/"], ["./master.m3u8"],
    ["v360", "seg_000.TS"], ["V360", "index.m3u8"], ["subs", "mn.vtt "], ["master.m3u8\0"],
  ];
  it.each(bad)("rejects %j", (...parts) => {
    expect(normalizeStreamPath(parts)).toBeNull();
  });
  it("documents allowed patterns", () => {
    expect(listAllowedStreamPatterns().length).toBe(4);
  });
});

describe("CSV/XLSX export and injection protection", () => {
  it("neutralizes formula-like values", () => {
    for (const v of ["=1+1", "+SUM(A1)", "-2+3", "@SUM(A1)", "\t=1", "\r=1"]) {
      const s = sanitizeCsvValue(v);
      expect(s.startsWith("'")).toBe(true);
    }
    expect(sanitizeCsvValue("Энгийн нэр")).toBe("Энгийн нэр");
    expect(sanitizeCsvValue(null)).toBe("");
    expect(sanitizeCsvValue(42)).toBe("42");
  });
  it("escapes quotes, commas and newlines", () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('he said "hi"')).toBe('"he said ""hi"""');
    expect(escapeCsvCell("line1\nline2")).toBe('"line1\nline2"');
  });
  it("builds UTF-8 BOM CSV with header row", () => {
    const csv = buildCsv([{ key: "a", header: "Нэр" }, { key: "b", header: "Утга" }], [{ a: "=cmd|' /C calc'!A0", b: 5 }]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("Нэр,Утга\r\n");
    expect(csv).toContain("'=cmd|' /C calc'!A0,5");
  });
  it("builds a real XLSX buffer", async () => {
    const buf = await buildXlsx("Orders", [{ key: "a", header: "Нэр" }, { key: "b", header: "Дүн" }], [{ a: "=1+1", b: 3900 }]);
    expect(buf.length).toBeGreaterThan(500);
    expect(buf.subarray(0, 2).toString("ascii")).toBe("PK");
  });
  it("names export files safely", () => {
    expect(exportFileName("ai-ulger-orders", "csv")).toMatch(/^ai-ulger-orders-\d{12}\.csv$/);
  });
});

describe("video upload validation", () => {
  const ftyp = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom", "ascii"), Buffer.alloc(16)]);
  const ebml = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(16)]);
  it("accepts mp4/mov ftyp and mkv/webm EBML", () => {
    expect(looksLikeVideoContainer(ftyp, ".mp4")).toBe(true);
    expect(looksLikeVideoContainer(ftyp, ".mov")).toBe(true);
    expect(looksLikeVideoContainer(ebml, ".mkv")).toBe(true);
    expect(looksLikeVideoContainer(ebml, ".webm")).toBe(true);
  });
  it("rejects mismatched containers and short buffers", () => {
    expect(looksLikeVideoContainer(ftyp, ".mkv")).toBe(false);
    expect(looksLikeVideoContainer(ebml, ".mp4")).toBe(false);
    expect(looksLikeVideoContainer(Buffer.from("hello"), ".mp4")).toBe(false);
    expect(looksLikeVideoContainer(Buffer.from("%PDF-1.4....."), ".mp4")).toBe(false);
  });
  it("allows only known video extensions", () => {
    expect(videoExtFor("movie.MP4")).toBe(".mp4");
    expect(videoExtFor("clip.webm")).toBe(".webm");
    expect(videoExtFor("script.exe")).toBeNull();
    expect(videoExtFor("noext")).toBeNull();
    expect(videoExtFor("evil.mp4.html")).toBeNull();
  });
});
