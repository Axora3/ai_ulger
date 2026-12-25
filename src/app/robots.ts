import type { MetadataRoute } from "next";

const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/account", "/api/", "/checkout", "/payment-status", "/watch", "/login", "/register", "/reset-password", "/verify-email"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
