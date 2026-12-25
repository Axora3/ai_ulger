"use client";

import { useEffect } from "react";

/** Service worker-ийг production build дээр бүртгэнэ (dev дээр cache төөрөгдөл үүсгэхээс зайлсхийхийн тулд унтраана). */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    const enabled = process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_SW_ENABLE === "1";
    if (!enabled) return;
    const onLoad = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    };
    if (document.readyState === "complete") onLoad();
    else window.addEventListener("load", onLoad, { once: true });
    return () => window.removeEventListener("load", onLoad);
  }, []);
  return null;
}
