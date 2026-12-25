import type { MetadataRoute } from "next";
import { getDb } from "@/server/db";

export const dynamic = "force-dynamic";

const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticPaths: { path: string; priority: number; freq: "daily" | "weekly" | "monthly" }[] = [
    { path: "/", priority: 1, freq: "daily" },
    { path: "/movies", priority: 0.9, freq: "daily" },
    { path: "/series", priority: 0.9, freq: "daily" },
    { path: "/new", priority: 0.8, freq: "daily" },
    { path: "/trending", priority: 0.8, freq: "daily" },
    { path: "/coming-soon", priority: 0.6, freq: "weekly" },
    { path: "/genres", priority: 0.6, freq: "weekly" },
    { path: "/pricing", priority: 0.8, freq: "weekly" },
    { path: "/search", priority: 0.3, freq: "weekly" },
  ];
  const entries: MetadataRoute.Sitemap = staticPaths.map((s) => ({
    url: `${base}${s.path}`,
    lastModified: new Date(),
    changeFrequency: s.freq,
    priority: s.priority,
  }));
  try {
    const db = await getDb();
    const movies = await db.query<{ slug: string; updated_at: string | Date }>(
      "SELECT slug, updated_at FROM movies WHERE deleted_at IS NULL AND status = 'PUBLISHED' ORDER BY updated_at DESC LIMIT 5000",
    );
    for (const m of movies.rows) {
      entries.push({ url: `${base}/movies/${m.slug}`, lastModified: new Date(m.updated_at), changeFrequency: "weekly", priority: 0.7 });
    }
    const genres = await db.query<{ slug: string }>("SELECT slug FROM genres ORDER BY sort_order");
    for (const g of genres.rows) {
      entries.push({ url: `${base}/genres/${g.slug}`, changeFrequency: "weekly", priority: 0.5 });
    }
  } catch {
    // DB боломжгүй үед зөвхөн статик маршрутуудыг буцаана.
  }
  return entries;
}
