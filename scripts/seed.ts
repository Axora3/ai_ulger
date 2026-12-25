/**
 * AI Үлгэр — анхны өгөгдөл (roles, plans, genres, 12 эх контент, admin).
 * Production-д ажиллуулахыг хориглоно (ALLOW_PROD_SEED=1 бол зөвшөөрнө).
 * Дахин ажиллуулахад аюулгүй (idempotent) — байгаа мэдээллийг эвдэхгүй.
 */
import crypto from "node:crypto";
import { getDb } from "../src/server/db";
import { hashPassword } from "../src/server/crypto";
import { getAppEnv } from "../src/server/env";
import { PERMISSIONS, ROLE_PERMISSIONS, STAFF_ROLES } from "../src/lib/permissions";
import { ROLE_LABELS } from "../src/lib/constants";
import { DEFAULT_BANK, DEFAULT_REWARDS, DEFAULT_SITE, setSetting } from "../src/server/settings";
import { BANK_SETTINGS_KEY, SITE_SETTINGS_KEY } from "../src/lib/constants";
import { normalizeEmail } from "../src/lib/normalize";
import type { Motif, Palette } from "../src/server/media/seed-art";

type SeedMovie = {
  slug: string;
  title: string;
  originalTitle?: string;
  description: string;
  type: "MOVIE" | "SERIES";
  year: number;
  releaseDate?: string;
  ageRating: string;
  durationSeconds: number | null;
  accessType: "FREE" | "PAID";
  isFeatured?: boolean;
  isComingSoon?: boolean;
  comingSoonAt?: string;
  heroTagline?: string;
  genres: string[];
  tags: string[];
  motif: Motif;
  palette: Palette;
  seed: number;
  series?: { seasons: { number: number; title: string; episodes: { number: number; title: string; description: string; isFree?: boolean }[] }[] };
  introStart?: number;
  introEnd?: number;
};

const PALETTES: Record<string, Palette> = {
  red: { a: "#2a0709", b: "#7a0c14", accent: "#e50914", soft: "#ffd9c2" },
  teal: { a: "#041a1c", b: "#0b4a4f", accent: "#26c6b8", soft: "#d7fff6" },
  amber: { a: "#241303", b: "#6a3606", accent: "#f2a33a", soft: "#fff0cf" },
  indigo: { a: "#090b2a", b: "#232a7a", accent: "#7c8cff", soft: "#e5e8ff" },
  cyan: { a: "#031425", b: "#0a3a5c", accent: "#3ab7ff", soft: "#d6f2ff" },
  emerald: { a: "#05180f", b: "#0f4a2d", accent: "#3ddc97", soft: "#dcffee" },
  gold: { a: "#1c1404", b: "#5b3d08", accent: "#e7b53c", soft: "#fff3cc" },
  violet: { a: "#160624", b: "#4b147a", accent: "#b46cff", soft: "#f0dcff" },
  rose: { a: "#230611", b: "#701436", accent: "#ff4f87", soft: "#ffe0ea" },
  steel: { a: "#0c1015", b: "#27323f", accent: "#8fa9c4", soft: "#eef4fb" },
};

export const SEED_MOVIES: SeedMovie[] = [
  {
    slug: "sarny-okhin", title: "Сарны охин", originalTitle: "Daughter of the Moon", year: 2026, releaseDate: "2026-11-20",
    description: "Сарны гадаргуу дээр төрсөн охин дэлхий рүү буцах замаа хайж, өөрийн гарал үүслийн нууцыг нээдэг. Гэр бүл, эр зориг, гэрлийн тухай дулаан түүх.",
    type: "MOVIE", ageRating: "6+", durationSeconds: null, accessType: "PAID", isFeatured: true,
    heroTagline: "Гэрэл хаанаас ч эхэлж болно.", genres: ["sci-fi", "fantasy"], tags: ["moon", "space", "family"],
    motif: "moon", palette: PALETTES.indigo, seed: 11,
  },
  {
    slug: "talyn-duu", title: "Талын дуу", originalTitle: "Song of the Steppe", year: 2026, releaseDate: "2026-10-03",
    description: "Хөдөөнөөс хот руу нүүсэн морин хуурч эцгийнхээ дууг орчин үеийн хөгжимтэй хослуулж, талын дуугаа дэлхийд таниулахыг мөрөөддөг.",
    type: "MOVIE", ageRating: "0+", durationSeconds: null, accessType: "PAID",
    heroTagline: "Дуу үе үеийг холбодог.", genres: ["drama", "music"], tags: ["steppe", "music", "family"],
    motif: "steppe", palette: PALETTES.amber, seed: 23,
  },
  {
    slug: "ulaanbaataryn-odod", title: "Улаанбаатарын одод", originalTitle: "Stars of Ulaanbaatar", year: 2026, releaseDate: "2026-09-12",
    description: "Шөнийн хотын гэрэл дор танилцсан хоёр залуу нэгэн кино бүтээхээр шийдэж, мөрөөдөл ба бодит байдлын зааг дээр өөрсдийгөө дахин нээдэг.",
    type: "MOVIE", ageRating: "12+", durationSeconds: null, accessType: "PAID",
    heroTagline: "Хот бүхнийг гэрэлтүүлдэггүй.", genres: ["drama", "romance"], tags: ["city", "night", "music"],
    motif: "city", palette: PALETTES.rose, seed: 37,
  },
  {
    slug: "dalain-doorkh-gerel", title: "Далай доорх гэрэл", originalTitle: "Light Beneath the Sea", year: 2026, releaseDate: "2026-08-08",
    description: "Далайн гүнд судалгаа хийж байсан баг үл мэдэгдэх гэрлийн эх сурвалжийг олж, дотоод ертөнц рүүгээ буцах замаа хайх адал явдалд ордог.",
    type: "MOVIE", ageRating: "6+", durationSeconds: null, accessType: "PAID",
    heroTagline: "Гүнд ч гэрэл байдаг.", genres: ["adventure", "sci-fi"], tags: ["ocean", "mystery", "journey"],
    motif: "ocean", palette: PALETTES.cyan, seed: 41,
  },
  {
    slug: "oiin-amisgal", title: "Ойн амьсгал", originalTitle: "Breath of the Forest", year: 2026, releaseDate: "2026-07-15",
    description: "Монголын байгалийн өвөрмөц ой, түүний амьдралын мөчлөгийг тандан харуулсан нам гүм баримтат кино. Үзэгч бүрт үнэгүй.",
    type: "MOVIE", ageRating: "0+", durationSeconds: null, accessType: "FREE",
    heroTagline: "Байгаль өөрөө ярьдаг.", genres: ["documentary", "family"], tags: ["forest", "nature", "calm"],
    motif: "forest", palette: PALETTES.emerald, seed: 53,
  },
  {
    slug: "tsagiin-portal", title: "Цагийн портал", originalTitle: "The Time Portal", year: 2026, releaseDate: "2026-06-01",
    description: "Дэлхийн өөр өөр цаг үеийг холбосон нууц порталыг санамсаргүй нээсэн судлаач бүсгүй түүхээ өөрчлөхгүйн тулд цагтай уралддаг.",
    type: "SERIES", ageRating: "12+", durationSeconds: null, accessType: "PAID", isFeatured: true,
    heroTagline: "Цаг бол зөвхөн нэг чиглэлд урсдаггүй.", genres: ["sci-fi", "adventure"], tags: ["time", "portal", "mystery"],
    motif: "portal", palette: PALETTES.violet, seed: 67,
    introStart: 0, introEnd: 3,
    series: {
      seasons: [
        {
          number: 1, title: "1-р улирал",
          episodes: [
            { number: 1, title: "Хаалга нээгдэх үед", description: "Судлаач Дөлгөөн лабораторийн шөнийн ээлжид хачин гэрлийн цацрал илрүүлнэ. Эхний анги үнэгүй.", isFree: true },
            { number: 2, title: "Долоо хоногийн дараа", description: "Портал Дөлгөөнийг долоо хоногийн дараах хот руу шиднэ. Тэнд түүнийг хэн нэгэн хүлээж байв." },
            { number: 3, title: "Буцах зам", description: "Портал хаагдахын өмнө Дөлгөөн өөрийн шийдвэрийн үнийг ойлгоно." },
          ],
        },
      ],
    },
  },
  {
    slug: "suun-zamyn-huleelt", title: "Сүүн замын хүлээлт", originalTitle: "Waiting on the Milky Way", year: 2026, releaseDate: "2026-05-10",
    description: "Алс оддын хооронд захидал зөөдөг шууданч охин нэгэн захидал хүлээгчээ олж, зай ба цаг хугацааны цаанаа хайр төрдөг.",
    type: "SERIES", ageRating: "12+", durationSeconds: null, accessType: "PAID",
    heroTagline: "Зай бол зөвхөн тоо.", genres: ["romance", "sci-fi"], tags: ["space", "romance", "letter"],
    motif: "orbit", palette: PALETTES.teal, seed: 71,
    series: {
      seasons: [
        {
          number: 1, title: "1-р улирал",
          episodes: [
            { number: 1, title: "Хүлээгч", description: "Шууданч Номин хорин жилийн өмнө илгээсэн захидлыг хүргэхээр явна. Эхний анги үнэгүй.", isFree: true },
            { number: 2, title: "Оддын цаана", description: "Номин хариу захидал бичих үед хоёр ертөнцийн зай багасах шинжтэй болно." },
          ],
        },
      ],
    },
  },
  {
    slug: "anguuchnyn-suuder", title: "Ангуучны сүүдэр", originalTitle: "Hunter's Shadow", year: 2026, releaseDate: "2026-04-02",
    description: "Уулын хязгаарт амьдардаг ангууч эцэг, хүү хоёр үл таних мөрний мөрийг даган нууц суурин руу санамсаргүй орж, аюултай нууцыг мэдэх болдог.",
    type: "MOVIE", ageRating: "16+", durationSeconds: null, accessType: "PAID",
    heroTagline: "Уул нууцаа хадгалдаг.", genres: ["thriller", "adventure"], tags: ["mountains", "mystery", "survival"],
    motif: "peaks", palette: PALETTES.steel, seed: 83,
  },
  {
    slug: "elsnii-nuuts", title: "Элсний нууц", originalTitle: "Secret of the Dunes", year: 2026, releaseDate: "2026-03-18",
    description: "Говийн элсэн манхан дор нуугдсан эртний хотыг хайж явсан экспедиц элсний салхинд зам алдаж, домог бодит болохыг мэдэрдэг.",
    type: "MOVIE", ageRating: "6+", durationSeconds: null, accessType: "PAID",
    heroTagline: "Элс бүхнийг санаж байдаг.", genres: ["adventure", "fantasy"], tags: ["desert", "gobi", "legend"],
    motif: "dunes", palette: PALETTES.gold, seed: 89,
  },
  {
    slug: "boroony-daraakh-khot", title: "Борооны дараах хот", originalTitle: "The City After Rain", year: 2026, releaseDate: "2026-02-14",
    description: "Бороо орсны дараах нэгэн шөнө хотын нэгэн хороололд гарсан нууцлаг алдагдлыг эмч эмэгтэй өөрийн ажиглалтаар шинжлэх ухааны аргаар тайлж эхэлдэг.",
    type: "MOVIE", ageRating: "16+", durationSeconds: null, accessType: "PAID",
    heroTagline: "Бороо зарим ул мөрийг арилгадаггүй.", genres: ["thriller", "drama"], tags: ["rain", "city", "mystery"],
    motif: "rain", palette: PALETTES.teal, seed: 97,
  },
  {
    slug: "galyn-davalgaa", title: "Галын давалгаа", originalTitle: "Wave of Fire", year: 2027, releaseDate: "2027-02-01",
    description: "Нарны давалгааны дараа үлдсэн хүн төрөлхтөн шинэ эрчим хүчний эх сурвалжийг хамгаалахын төлөө нэгддэг. Тун удахгүй.",
    type: "MOVIE", ageRating: "12+", durationSeconds: null, accessType: "PAID", isComingSoon: true, comingSoonAt: "2027-02-01T00:00:00.000Z",
    heroTagline: "Дараагийн давалгаа ирж байна.", genres: ["action", "sci-fi"], tags: ["future", "hero", "fire"],
    motif: "rays", palette: PALETTES.red, seed: 101,
  },
  {
    slug: "tomor-khot", title: "Төмөр хот", originalTitle: "Iron City", year: 2027, releaseDate: "2027-04-15",
    description: "Ирээдүйн мега хотын доогуур нуугдсан хиймэл оюуны сүлжээ сэргэж, хотын залуус түүнийг зогсоох нууц бүлэг байгуулдаг. Тун удахгүй.",
    type: "SERIES", ageRating: "16+", durationSeconds: null, accessType: "PAID", isComingSoon: true, comingSoonAt: "2027-04-15T00:00:00.000Z",
    heroTagline: "Хот сэрж байна.", genres: ["sci-fi", "thriller"], tags: ["future", "city", "ai"],
    motif: "grid", palette: PALETTES.red, seed: 113,
    series: { seasons: [{ number: 1, title: "1-р улирал", episodes: [{ number: 1, title: "Сэрэлт", description: "Тун удахгүй гарах анги." }] }] },
  },
];

const GENRES: { slug: string; name: string; description: string; sort: number }[] = [
  { slug: "sci-fi", name: "Шинжлэх ухааны уран зөгнөл", description: "Ирээдүй, сансар, технологийн төсөөлөл.", sort: 1 },
  { slug: "fantasy", name: "Фэнтези", description: "Домог, ид шид, шинэ ертөнц.", sort: 2 },
  { slug: "drama", name: "Драм", description: "Хүний сэтгэл, харилцааны гүн түүхүүд.", sort: 3 },
  { slug: "adventure", name: "Адал явдал", description: "Аялал, нээлт, эр зориг.", sort: 4 },
  { slug: "romance", name: "Романтик", description: "Хайр, хүлээлт, зүрхний түүхүүд.", sort: 5 },
  { slug: "thriller", name: "Триллер", description: "Нууц, аюул, тааварт сэтгэл зүй.", sort: 6 },
  { slug: "family", name: "Гэр бүл", description: "Бүх насны үзэгчдэд тохирох дулаан түүхүүд.", sort: 7 },
  { slug: "documentary", name: "Баримтат", description: "Бодит ертөнцийг тандан харуулсан бүтээлүүд.", sort: 8 },
  { slug: "music", name: "Хөгжим", description: "Аялгуу, дуу хоолойн түүхүүд.", sort: 9 },
  { slug: "action", name: "Экшн", description: "Хурд, хүч, тэмцэл.", sort: 10 },
];

const TAGS: { slug: string; name: string }[] = [
  { slug: "moon", name: "Сар" }, { slug: "space", name: "Сансар" }, { slug: "family", name: "Гэр бүл" },
  { slug: "steppe", name: "Тал" }, { slug: "music", name: "Хөгжим" }, { slug: "city", name: "Хот" },
  { slug: "night", name: "Шөнө" }, { slug: "ocean", name: "Далай" }, { slug: "mystery", name: "Нууц" },
  { slug: "journey", name: "Аялал" }, { slug: "forest", name: "Ой" }, { slug: "nature", name: "Байгаль" },
  { slug: "calm", name: "Тайван" }, { slug: "time", name: "Цаг" }, { slug: "portal", name: "Портал" },
  { slug: "romance", name: "Хайр" }, { slug: "letter", name: "Захидал" }, { slug: "mountains", name: "Уул" },
  { slug: "survival", name: "Амьд үлдэх" }, { slug: "desert", name: "Цөл" }, { slug: "gobi", name: "Говь" },
  { slug: "legend", name: "Домог" }, { slug: "rain", name: "Бороо" }, { slug: "future", name: "Ирээдүй" },
  { slug: "hero", name: "Баатар" }, { slug: "fire", name: "Гал" }, { slug: "ai", name: "Хиймэл оюун" },
];

function randomPassword(): string {
  return `Ulger-${crypto.randomBytes(9).toString("base64url")}9`;
}

async function main() {
  if (getAppEnv() === "production" && process.env.ALLOW_PROD_SEED !== "1") {
    console.error("Seed production орчинд хоригтой. Зориуд хийх бол ALLOW_PROD_SEED=1 тохируулна уу.");
    process.exit(1);
  }
  const db = await getDb();
  console.log("[seed] start");

  // ── Roles & permissions ──
  for (const role of ["SUPER_ADMIN", "ADMIN", ...STAFF_ROLES.filter((r) => r !== "SUPER_ADMIN" && r !== "ADMIN"), "USER"]) {
    await db.query(
      `INSERT INTO roles(code, name, description, is_admin) VALUES ($1,$2,$3,$4)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, is_admin = EXCLUDED.is_admin`,
      [role, ROLE_LABELS[role] ?? role, ROLE_LABELS[role] ?? role, role !== "USER"],
    );
  }
  for (const [code, desc] of Object.entries(PERMISSIONS)) {
    await db.query("INSERT INTO permissions(code, description) VALUES ($1,$2) ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description", [code, desc]);
  }
  for (const [role, perms] of Object.entries(ROLE_PERMISSIONS)) {
    for (const p of perms) {
      await db.query("INSERT INTO role_permissions(role_code, permission_code) VALUES ($1,$2) ON CONFLICT DO NOTHING", [role, p]);
    }
  }

  // ── Settings defaults (bank config is intentionally empty) ──
  const initSetting = async (key: string, value: object) => {
    await db.query("INSERT INTO system_settings(key, value) VALUES ($1,$2::jsonb) ON CONFLICT (key) DO NOTHING", [key, JSON.stringify(value)]);
  };
  await initSetting(BANK_SETTINGS_KEY, DEFAULT_BANK);
  await initSetting(SITE_SETTINGS_KEY, DEFAULT_SITE);
  await initSetting("rewards", DEFAULT_REWARDS);
  const undo = process.env.SEED_DEFAULTS === "1";
  if (undo) {
    await setSetting(db, BANK_SETTINGS_KEY, DEFAULT_BANK, null);
    await setSetting(db, SITE_SETTINGS_KEY, DEFAULT_SITE, null);
    await setSetting(db, "rewards", DEFAULT_REWARDS, null);
  }

  // ── Plans (locked business rules: 3900₮/30 хоног, 7900₮/30 хоног) ──
  const ensurePlan = async (code: "SINGLE_MOVIE" | "PREMIUM", name: string, description: string, price: number, days: number, sort: number) => {
    const existing = await db.query<{ id: string }>("SELECT id FROM plans WHERE code = $1", [code]);
    let planId: string;
    if (existing.rows.length === 0) {
      const ins = await db.query<{ id: string }>(
        "INSERT INTO plans(code, name, description, is_active, is_visible, sort_order) VALUES ($1,$2,$3,true,true,$4) RETURNING id",
        [code, name, description, sort],
      );
      planId = ins.rows[0].id;
    } else {
      planId = existing.rows[0].id;
    }
    const pp = await db.query("SELECT 1 FROM plan_prices WHERE plan_id = $1 AND is_active = true", [planId]);
    if (pp.rows.length === 0) {
      await db.query("INSERT INTO plan_prices(plan_id, price_mnt, duration_days, is_active) VALUES ($1,$2,$3,true)", [planId, price, days]);
    }
  };
  await ensurePlan("SINGLE_MOVIE", "Нэг кино", "Сонгосон нэг киног 30 хоногийн турш үзэх эрх. PREMIUM-ийн бүх давуу талгүй.", 3900, 30, 1);
  await ensurePlan("PREMIUM", "PREMIUM", "30 хоногийн турш бүх төлбөртэй кино, цувралыг хязгааргүй үзэх эрх.", 7900, 30, 2);

  // ── Genres & tags ──
  for (const g of GENRES) {
    await db.query(
      `INSERT INTO genres(slug, name, description, sort_order) VALUES ($1,$2,$3,$4)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, sort_order = EXCLUDED.sort_order`,
      [g.slug, g.name, g.description, g.sort],
    );
  }
  for (const t of TAGS) {
    await db.query("INSERT INTO tags(slug, name) VALUES ($1,$2) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name", [t.slug, t.name]);
  }

  // ── Accounts (seed only; admin MFA-г эхний нэвтрэлтээр /admin/security хуудсаар тохируулна) ──
  const adminEmail = (process.env.SEED_ADMIN_EMAIL ?? "admin@aiulger.local").trim();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || randomPassword();
  const adminEmailLower = normalizeEmail(adminEmail);
  let adminId: string;
  const adminExisting = await db.query<{ id: string }>("SELECT id FROM profiles WHERE email_lower = $1", [adminEmailLower]);
  if (adminExisting.rows.length > 0) {
    adminId = adminExisting.rows[0].id;
    await db.query("UPDATE profiles SET role_code = 'SUPER_ADMIN', status = 'ACTIVE' WHERE id = $1", [adminId]);
    console.log(`[seed] admin exists: ${adminEmail} (password өөрчлөгдөөгүй)`);
  } else {
    const hash = await hashPassword(adminPassword);
    const ref = `ADMIN${crypto.randomInt(100, 999)}`;
    const ins = await db.query<{ id: string }>(
      `INSERT INTO profiles(email, email_lower, password_hash, name, role_code, referral_code, email_verified_at)
       VALUES ($1,$2,$3,'Системийн админ','SUPER_ADMIN',$4,now()) RETURNING id`,
      [adminEmail, adminEmailLower, hash, ref],
    );
    adminId = ins.rows[0].id;
    console.log(`[seed] SUPER_ADMIN created: ${adminEmail}`);
    if (!process.env.SEED_ADMIN_PASSWORD) console.log(`[seed] admin temporary password (нэг удаа хэвлэв): ${adminPassword}`);
  }

  const demoEmail = (process.env.SEED_DEMO_EMAIL ?? "demo@aiulger.local").trim();
  const demoPassword = process.env.SEED_DEMO_PASSWORD || randomPassword();
  const demoEmailLower = normalizeEmail(demoEmail);
  const demoExisting = await db.query<{ id: string }>("SELECT id FROM profiles WHERE email_lower = $1", [demoEmailLower]);
  if (demoExisting.rows.length === 0 && process.env.SEED_SKIP_DEMO !== "1") {
    const hash = await hashPassword(demoPassword);
    const ref = `DEMO${crypto.randomInt(1000, 9999)}`;
    const ins = await db.query<{ id: string }>(
      `INSERT INTO profiles(email, email_lower, password_hash, name, role_code, referral_code, email_verified_at)
       VALUES ($1,$2,$3,'Демо хэрэглэгч','USER',$4,now()) RETURNING id`,
      [demoEmail, demoEmailLower, hash, ref],
    );
    await db.query("INSERT INTO notification_preferences(user_id) VALUES ($1) ON CONFLICT DO NOTHING", [ins.rows[0].id]);
    console.log(`[seed] demo user created: ${demoEmail}`);
    if (!process.env.SEED_DEMO_PASSWORD) console.log(`[seed] demo temporary password (нэг удаа хэвлэв): ${demoPassword}`);
  }

  // ── Content ──
  let created = 0;
  for (const m of SEED_MOVIES) {
    const existing = await db.query<{ id: string }>("SELECT id FROM movies WHERE slug = $1", [m.slug]);
    if (existing.rows.length > 0) continue;
    const ins = await db.query<{ id: string }>(
      `INSERT INTO movies(slug, title, original_title, description, type, release_date, production_year, original_language, age_rating,
                          poster_url, backdrop_url, status, access_type, price_mnt, premium_included, is_coming_soon, coming_soon_at,
                          is_featured, hero_tagline, intro_start_seconds, intro_end_seconds, created_by, published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'mn',$8,$9,$10,'PUBLISHED',$11,$12,true,$13,$14,$15,$16,$17,$18,$19,now()::timestamptz - interval '1 day')
       RETURNING id`,
      [
        m.slug, m.title, m.originalTitle ?? null, m.description, m.type, m.releaseDate ?? null, m.year, m.ageRating,
        `/seed/posters/${m.slug}.svg`, `/seed/backdrops/${m.slug}.svg`, m.accessType, m.accessType === "FREE" ? 0 : 3900,
        m.isComingSoon ?? false, m.comingSoonAt ?? null, m.isFeatured ?? false, m.heroTagline ?? null,
        m.introStart ?? null, m.introEnd ?? null, adminId,
      ],
    );
    const movieId = ins.rows[0].id;
    for (const g of m.genres) {
      await db.query("INSERT INTO movie_genres(movie_id, genre_id) SELECT $1, id FROM genres WHERE slug = $2 ON CONFLICT DO NOTHING", [movieId, g]);
    }
    for (const t of m.tags) {
      await db.query("INSERT INTO content_tags(movie_id, tag_id) SELECT $1, id FROM tags WHERE slug = $2 ON CONFLICT DO NOTHING", [movieId, t]);
    }
    await db.query(
      `INSERT INTO content_rights(movie_id, rights_owner, license_status, source, commercial_use_permitted, territory, evidence_ref, ai_generated_disclosure, approved_by, approved_at)
       VALUES ($1,'AI Үлгэр','OWNED_ORIGINAL','Seed анхны metadata + өөрсдийн SVG урлат + FFmpeg synthetic demo видео',true,'Mongolia','seed:generate-media','Metadata нь зохиомол; постер/backdrop нь процедур SVG; видео нь FFmpeg-ээр үүсгэсэн синтетик тест клип (бодит уран сайхны бүтээл биш).',$2,now())`,
      [movieId, adminId],
    );
    if (m.series) {
      for (const s of m.series.seasons) {
        const sIns = await db.query<{ id: string }>(
          "INSERT INTO seasons(movie_id, season_number, title) VALUES ($1,$2,$3) RETURNING id",
          [movieId, s.number, s.title],
        );
        for (const ep of s.episodes) {
          await db.query(
            `INSERT INTO episodes(movie_id, season_id, episode_number, title, description, is_free, intro_start_seconds, intro_end_seconds, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PUBLISHED')`,
            [movieId, sIns.rows[0].id, ep.number, ep.title, ep.description, ep.isFree ?? false, m.introStart ?? null, m.introEnd ?? null],
          );
        }
      }
    }
    created++;
  }
  console.log(`[seed] movies inserted: ${created} (нийт seed жагсаалт ${SEED_MOVIES.length})`);

  // Hero banners for featured movies (if table empty)
  const bannerCount = await db.query<{ c: string }>("SELECT count(*)::text AS c FROM banners");
  if (Number(bannerCount.rows[0].c) === 0) {
    const featured = await db.query<{ id: string; title: string; hero_tagline: string | null; backdrop_url: string | null }>(
      "SELECT id, title, hero_tagline, backdrop_url FROM movies WHERE is_featured = true AND deleted_at IS NULL ORDER BY created_at ASC",
    );
    let sort = 0;
    for (const f of featured.rows) {
      await db.query(
        "INSERT INTO banners(title, subtitle, movie_id, image_url, cta_label, is_active, sort_order) VALUES ($1,$2,$3,$4,'Үзэх',true,$5)",
        [f.title, f.hero_tagline, f.id, f.backdrop_url, sort++],
      );
    }
  }

  // Collection
  const coll = await db.query<{ id: string }>("SELECT id FROM collections WHERE slug = 'shine-ertonts'");
  if (coll.rows.length === 0) {
    const c = await db.query<{ id: string }>(
      "INSERT INTO collections(slug, title, description, is_active) VALUES ('shine-ertonts','Шинэ ертөнцүүд','AI Үлгэр-ийн анхны цуглуулга — шинэ төсөөллийн ертөнцүүд.',true) RETURNING id",
    );
    const movies = await db.query<{ id: string }>("SELECT id FROM movies WHERE is_coming_soon = false ORDER BY created_at ASC LIMIT 8");
    let i = 0;
    for (const mv of movies.rows) {
      await db.query("INSERT INTO collection_items(collection_id, movie_id, sort_order) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [c.rows[0].id, mv.id, i++]);
    }
  }

  console.log("[seed] done");
  await db.close();
}

if (process.argv[1] && /scripts[\\/]seed\.(ts|js)$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error("[seed] failed:", err);
    process.exit(1);
  });
}
