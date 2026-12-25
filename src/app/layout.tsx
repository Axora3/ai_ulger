import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/manrope/index.css";
import "./globals.css";
import { APP_NAME, APP_TAGLINE } from "@/lib/constants";
import { PwaRegister } from "@/components/PwaRegister";

const appUrl = process.env.APP_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: `${APP_NAME} — Монголын AI кино платформ`,
    template: `%s | ${APP_NAME}`,
  },
  description: `${APP_TAGLINE} Монгол хэл дээрх кино, цуврал, AI бүтээлүүдийг өндөр чанартайгаар үзээрэй.`,
  applicationName: APP_NAME,
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "black-translucent" },
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    locale: "mn_MN",
    siteName: APP_NAME,
    title: `${APP_NAME} — Монголын AI кино платформ`,
    description: APP_TAGLINE,
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512, alt: APP_NAME }],
  },
  twitter: {
    card: "summary_large_image",
    title: `${APP_NAME} — Монголын AI кино платформ`,
    description: APP_TAGLINE,
    images: ["/icons/icon-512.png"],
  },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  themeColor: "#080808",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="mn" suppressHydrationWarning>
      <body className="min-h-dvh bg-ink text-zinc-100 antialiased">
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
