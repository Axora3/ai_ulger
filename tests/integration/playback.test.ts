import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import type { Db } from "@/server/db";
import {
  setupTestEnv, teardownTestEnv, createUser, createAdmin, createMovie, enableBank, testMeta, expectAppError, pngReceipt,
} from "../helpers/fixtures";
import {
  authorizePlayback, endPlayback, getProgress, heartbeatPlayback, parsePlaybackToken, saveProgress, validateStreamToken,
} from "@/server/services/playback-service";
import { getStreamObject } from "@/server/stream";
import { createOrder, reviewOrder, submitPayment, requestRefund, reviewRefund, confirmRefund } from "@/server/services/payments-service";

let db: Db;
let admin: { id: string; role: string };

async function newDevice(userId: string, name = "Төхөөрөмж"): Promise<string> {
  const r = await db.query<{ id: string }>(
    "INSERT INTO user_devices(user_id, credential_hash, name) VALUES ($1,$2,$3) RETURNING id",
    [userId, `hash-${crypto.randomBytes(8).toString("hex")}`, name],
  );
  return r.rows[0].id;
}

async function buyPremium(userId: string) {
  const { order } = await createOrder(db, userId, { type: "PREMIUM" });
  await submitPayment(db, userId, order.id, {
    bankTransactionRef: `PB-${crypto.randomBytes(5).toString("hex").toUpperCase()}`, senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta(),
  });
  return reviewOrder(db, admin, order.id, "APPROVED", "ok");
}

beforeAll(async () => {
  db = await setupTestEnv();
  admin = { id: (await createAdmin(db, "SUPER_ADMIN")).id, role: "SUPER_ADMIN" };
  await enableBank(db);
});

afterAll(async () => {
  await teardownTestEnv();
});

describe("Playback authorize, HLS stream boundary", () => {
  it("үнэгүй кино: authorize → токен → master/segment амжилттай; буруу токен/зам/файл татгалзана", async () => {
    const u = await createUser(db);
    const dev = await newDevice(u.id);
    const movie = await createMovie(db, { accessType: "FREE", withAsset: true, withFiles: true });
    const res = await authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: movie.id });
    expect(res.blocked).toBe(false);
    if (res.blocked) return;
    expect(res.reused).toBe(false);
    expect(res.playback.streamBase).toBe(`/api/stream/${res.token}`);
    expect(parsePlaybackToken(res.token)?.sessionId).toBe(res.session.id);

    const master = await getStreamObject(res.token, ["master.m3u8"]);
    expect(master).not.toBe("INVALID_TOKEN");
    expect(master).not.toBe("INVALID_PATH");
    expect(master).not.toBe("NOT_FOUND");
    if (typeof master === "object") {
      expect(master.relative).toBe("master.m3u8");
      expect(master.contentType).toContain("mpegurl");
      expect(Buffer.from(master.body).toString("utf8")).toContain("#EXTM3U");
    }
    const seg = await getStreamObject(res.token, ["v360", "seg_000.ts"]);
    expect(typeof seg === "object" && seg.ok && seg.contentType).toBe("video/mp2t");
    // Файл байхгүй segment → NOT_FOUND
    expect(await getStreamObject(res.token, ["v360", "seg_001.ts"])).toBe("NOT_FOUND");
    // Path traversal/allowlist-д байхгүй зам → INVALID_PATH (token шалгахаас өмнө)
    for (const bad of [["../secret"], ["v360", "..", "..", "x"], ["subs", "mn.vtt/../../x"], ["master.m3u8", "extra"], ["v999", "index.m3u8"], ["v360", "seg_00.ts"]]) {
      expect(await getStreamObject(res.token, bad)).toBe("INVALID_PATH");
    }
    // Хуурамч/хугацаа дууссан токен → INVALID_TOKEN
    expect(await getStreamObject("garbage", ["master.m3u8"])).toBe("INVALID_TOKEN");
    const parts = res.token.split(".");
    const tampered = [...parts.slice(0, 5), parts[5].replace(/^./, (c) => (c === "a" ? "b" : "a"))].join(".");
    expect(await getStreamObject(tampered, ["master.m3u8"])).toBe("INVALID_TOKEN");
    expect(await getStreamObject(res.token, ["../master.m3u8"])).toBe("INVALID_PATH");
  });

  it("төлбөртэй контент: эрхгүй хэрэглэгчид ACCESS_DENIED; PREMIUM авсны дараа нээгдэнэ; зөвхөн нэг киноны эрх нөгөөд нээгдэхгүй", async () => {
    const u = await createUser(db);
    const dev = await newDevice(u.id);
    const paidA = await createMovie(db, { withAsset: true, withFiles: true });
    const paidB = await createMovie(db, { withAsset: true, withFiles: true });

    const denied = await expectAppError(() => authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: paidA.id }), "ACCESS_DENIED");
    expect(denied.status).toBe(403);

    // Зөвхөн A кино худалдаж авна → A нээгдэж, B хоригтой хэвээр.
    const order = (await createOrder(db, u.id, { type: "SINGLE_MOVIE", movieId: paidA.id })).order;
    await submitPayment(db, u.id, order.id, {
      bankTransactionRef: `PA-${crypto.randomBytes(5).toString("hex").toUpperCase()}`, senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta(),
    });
    await reviewOrder(db, admin, order.id, "APPROVED", "ok");
    const a = await authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: paidA.id });
    expect(a.blocked).toBe(false);
    if (!a.blocked) {
      expect(a.accessReason).toBe("MOVIE_ENTITLEMENT");
      await endPlayback(db, { userId: u.id, deviceId: dev, playbackSessionId: a.session.id });
    }
    await expectAppError(() => authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: paidB.id }), "ACCESS_DENIED");

    // PREMIUM авбал B (premium_included=true) нээгдэнэ.
    await buyPremium(u.id);
    const b = await authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: paidB.id });
    expect(b.blocked).toBe(false);
    if (!b.blocked) {
      expect(b.accessReason).toBe("PREMIUM");
      await endPlayback(db, { userId: u.id, deviceId: dev, playbackSessionId: b.session.id });
    }
  });

  it("нэг хэрэглэгч зэрэг 2 төхөөрөмжөөс үзэхэд CONCURRENT_STREAM; takeover=true үед өмнөх session/токен хүчингүй болно", async () => {
    const u = await createUser(db);
    const dev1 = await newDevice(u.id, "Утас");
    const dev2 = await newDevice(u.id, "ТВ");
    const movie = await createMovie(db, { accessType: "FREE", withAsset: true, withFiles: true });

    const first = await authorizePlayback(db, { userId: u.id, deviceId: dev1, movieId: movie.id });
    expect(first.blocked).toBe(false);
    if (first.blocked) return;

    const blocked = await authorizePlayback(db, { userId: u.id, deviceId: dev2, movieId: movie.id });
    expect(blocked.blocked).toBe(true);
    if (blocked.blocked) {
      expect(blocked.reason).toBe("CONCURRENT_STREAM");
      expect(blocked.active.deviceId).toBe(dev1);
      expect(blocked.active.deviceName).toBe("Утас");
      expect(blocked.active.movieId).toBe(movie.id);
    }
    // Эхний session хэвээр ажиллаж байна.
    expect(typeof (await getStreamObject(first.token, ["master.m3u8"])) === "object").toBe(true);

    // Ижил төхөөрөмж, ижил контент дээр дахин authorize → reused=true, өмнөх session үргэлжилнэ.
    const reused = await authorizePlayback(db, { userId: u.id, deviceId: dev1, movieId: movie.id });
    expect(reused.blocked).toBe(false);
    if (!reused.blocked) {
      expect(reused.reused).toBe(true);
      expect(reused.session.id).toBe(first.session.id);
    }

    // Takeover → өмнөх session REVOKED, токен хүчингүй, шинэ session идэвхтэй.
    const taken = await authorizePlayback(db, { userId: u.id, deviceId: dev2, movieId: movie.id, takeover: true });
    expect(taken.blocked).toBe(false);
    if (taken.blocked) return;
    expect(taken.tookOver).toBe(true);
    expect(taken.session.id).not.toBe(first.session.id);
    expect(await validateStreamToken(db, first.token)).toBeNull();
    expect(await getStreamObject(first.token, ["master.m3u8"])).toBe("INVALID_TOKEN");
    expect(typeof (await getStreamObject(taken.token, ["master.m3u8"])) === "object").toBe(true);

    const oldHb = await heartbeatPlayback(db, { userId: u.id, deviceId: dev1, playbackSessionId: first.session.id });
    expect(oldHb).toEqual({ active: false, reason: "REVOKED" });
    const hb = await heartbeatPlayback(db, { userId: u.id, deviceId: dev2, playbackSessionId: taken.session.id });
    expect(hb.active).toBe(true);
    if (hb.active) expect(hb.token).not.toBe(taken.token);

    const ended = await endPlayback(db, { userId: u.id, deviceId: dev2, playbackSessionId: taken.session.id });
    expect(ended.ended).toBe(true);
    expect(await validateStreamToken(db, taken.token)).toBeNull();
    // Дууссаны дараа өөр төхөөрөмж чөлөөтэй эхлүүлнэ.
    const next = await authorizePlayback(db, { userId: u.id, deviceId: dev1, movieId: movie.id });
    expect(next.blocked).toBe(false);
    if (!next.blocked) await endPlayback(db, { userId: u.id, deviceId: dev1, playbackSessionId: next.session.id });
  });

  it("lease дууссан үед heartbeat LEASE_EXPIRED, stream token хүчингүй; дахин authorize шинэ session үүсгэнэ", async () => {
    const u = await createUser(db);
    const dev = await newDevice(u.id);
    const movie = await createMovie(db, { accessType: "FREE", withAsset: true, withFiles: true });
    const a = await authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: movie.id });
    expect(a.blocked).toBe(false);
    if (a.blocked) return;
    // Lease-ийг 1 минутын өмнө дууссан болгоно.
    await db.query("UPDATE playback_sessions SET lease_expires_at = now() - interval '1 minute' WHERE id = $1", [a.session.id]);
    expect(await validateStreamToken(db, a.token)).toBeNull();
    const hb = await heartbeatPlayback(db, { userId: u.id, deviceId: dev, playbackSessionId: a.session.id });
    expect(hb).toEqual({ active: false, reason: "LEASE_EXPIRED" });
    // Дараагийн authorize хуучин lease-ийг EXPIRED болгож, шинэ session нээнэ.
    const b = await authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: movie.id });
    expect(b.blocked).toBe(false);
    if (!b.blocked) {
      expect(b.reused).toBe(false);
      expect(b.session.id).not.toBe(a.session.id);
      const old = await db.query<{ status: string; end_reason: string }>("SELECT status, end_reason FROM playback_sessions WHERE id = $1", [a.session.id]);
      expect(old.rows[0].status).toBe("EXPIRED");
      expect(old.rows[0].end_reason).toBe("LEASE_EXPIRED");
      await endPlayback(db, { userId: u.id, deviceId: dev, playbackSessionId: b.session.id });
    }
  });

  it("буцаалтаар эрх цуцлагдмагц heartbeat ENTITLEMENT_REVOKED буцааж, stream хаагдана", async () => {
    const u = await createUser(db);
    const dev = await newDevice(u.id);
    const movie = await createMovie(db, { withAsset: true, withFiles: true });
    // Эхлээд үзэхгүйгээр буцаалт хийх боломжгүй тул: PREMIUM авч, өөр үнэгүй контентгүйгээр шууд тест хийнэ.
    const { order } = await createOrder(db, u.id, { type: "SINGLE_MOVIE", movieId: movie.id });
    await submitPayment(db, u.id, order.id, {
      bankTransactionRef: `RF-${crypto.randomBytes(5).toString("hex").toUpperCase()}`, senderName: "Бат", receipt: { buffer: pngReceipt(), filename: "r.png" }, meta: testMeta(),
    });
    await reviewOrder(db, admin, order.id, "APPROVED", "ok");
    // Refund хүсэлт гаргахын тулд үзээгүй байх ёстой → эхлээд refund → approve (эрх хараахан цуцлагдахгүй) → тоглуулж эхлээд confirm хийхэд heartbeat мэдэрнэ.
    const rf = await requestRefund(db, u.id, order.id, "Үзэхээс өмнө буцаана");
    await reviewRefund(db, admin, rf.refundId, "APPROVED", "Зөвшөөрсөн");
    const a = await authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: movie.id });
    expect(a.blocked).toBe(false);
    if (a.blocked) return;
    await confirmRefund(db, admin, rf.refundId, `BANKRF-${crypto.randomBytes(4).toString("hex")}`);
    const hb = await heartbeatPlayback(db, { userId: u.id, deviceId: dev, playbackSessionId: a.session.id });
    expect(hb).toEqual({ active: false, reason: "ENTITLEMENT_REVOKED" });
    expect(await getStreamObject(a.token, ["master.m3u8"])).toBe("INVALID_TOKEN");
    await expectAppError(() => authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: movie.id }), "ACCESS_DENIED");
  });

  it("цуврал: үнэгүй анги эрхгүйгээр, төлбөртэй анги PREMIUM-ээр нээгдэнэ; дуусаагүй ангид authorize хоригтой", async () => {
    const u = await createUser(db);
    const dev = await newDevice(u.id);
    const series = await createMovie(db, { type: "SERIES", withAsset: false });
    const season = await db.query<{ id: string }>("INSERT INTO seasons(movie_id, season_number, title) VALUES ($1,1,'1-р улирал') RETURNING id", [series.id]);
    const assetRows = await db.query<{ id: string }>(
      "INSERT INTO video_assets(movie_id, kind, storage_provider, storage_key, status) VALUES ($1,'HLS','LOCAL','x','READY') RETURNING id", [series.id],
    );
    const epFree = await db.query<{ id: string }>(
      `INSERT INTO episodes(movie_id, season_id, episode_number, title, video_asset_id, is_free, status) VALUES ($1,$2,1,'Үнэгүй анги',$3,true,'PUBLISHED') RETURNING id`,
      [series.id, season.rows[0].id, assetRows.rows[0].id],
    );
    const epPaid = await db.query<{ id: string }>(
      `INSERT INTO episodes(movie_id, season_id, episode_number, title, video_asset_id, is_free, status) VALUES ($1,$2,2,'Төлбөртэй анги',$3,false,'PUBLISHED') RETURNING id`,
      [series.id, season.rows[0].id, assetRows.rows[0].id],
    );
    await db.query(
      `INSERT INTO episodes(movie_id, season_id, episode_number, title, is_free, status) VALUES ($1,$2,3,'Ноорог анги',false,'DRAFT')`,
      [series.id, season.rows[0].id],
    );

    const free = await authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: series.id });
    expect(free.blocked).toBe(false);
    if (!free.blocked) {
      expect(free.accessReason).toBe("FREE_EPISODE");
      expect(free.playback.episodeId).toBe(epFree.rows[0].id);
      expect(free.playback.nextEpisodeId).toBe(epPaid.rows[0].id);
      await endPlayback(db, { userId: u.id, deviceId: dev, playbackSessionId: free.session.id });
    }
    await expectAppError(() => authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: series.id, episodeId: epPaid.rows[0].id }), "ACCESS_DENIED");
    await buyPremium(u.id);
    const paid = await authorizePlayback(db, { userId: u.id, deviceId: dev, movieId: series.id, episodeId: epPaid.rows[0].id });
    expect(paid.blocked).toBe(false);
    if (!paid.blocked) {
      expect(paid.accessReason).toBe("PREMIUM");
      expect(paid.playback.episodeTitle).toBe("Төлбөртэй анги");
      await endPlayback(db, { userId: u.id, deviceId: dev, playbackSessionId: paid.session.id });
    }
  });

  it("үзсэн явц хадгалах: байрлал хязгаарлагдаж, 90%+ бол completed=true", async () => {
    const u = await createUser(db);
    const movie = await createMovie(db);
    expect(await getProgress(db, u.id, movie.id)).toBeNull();
    const p1 = await saveProgress(db, u.id, { movieId: movie.id, positionSeconds: 30.7, durationSeconds: 100 });
    expect(p1.positionSeconds).toBe(30);
    expect(p1.completionPercent).toBe(30);
    expect(p1.completed).toBe(false);
    const p2 = await saveProgress(db, u.id, { movieId: movie.id, positionSeconds: 500, durationSeconds: 100 });
    expect(p2.positionSeconds).toBe(100);
    expect(p2.completed).toBe(true);
    const saved = await getProgress(db, u.id, movie.id);
    expect(saved?.positionSeconds).toBe(100);
    expect(saved?.completed).toBe(true);
    const p3 = await saveProgress(db, u.id, { movieId: movie.id, positionSeconds: -5, durationSeconds: 100 });
    expect(p3.positionSeconds).toBe(0);
    await expectAppError(() => saveProgress(db, u.id, { movieId: crypto.randomUUID(), positionSeconds: 1, durationSeconds: 10 }), "NOT_FOUND");
  });
});
