export type ParsedUa = { browser: string; os: string; deviceType: "desktop" | "mobile" | "tablet" | "tv" | "other" };

/** Хялбар UA parser — device identification-д UA-г дангаар нь ашиглахгүй (зөвхөн харуулах зорилгоор). */
export function parseUserAgent(ua: string | null | undefined): ParsedUa {
  const s = ua ?? "";
  let browser = "Тодорхойгүй";
  if (/Edg\//i.test(s)) browser = "Microsoft Edge";
  else if (/OPR\/|Opera/i.test(s)) browser = "Opera";
  else if (/SamsungBrowser/i.test(s)) browser = "Samsung Internet";
  else if (/Firefox\//i.test(s)) browser = "Firefox";
  else if (/Chrome\//i.test(s)) browser = "Chrome";
  else if (/Safari\//i.test(s)) browser = "Safari";
  else if (/curl|node|undici/i.test(s)) browser = "API client";

  let os = "Тодорхойгүй";
  if (/Windows NT 10/i.test(s)) os = "Windows 10/11";
  else if (/Windows/i.test(s)) os = "Windows";
  else if (/iPhone|iPad|iPod/i.test(s)) os = /iPad/i.test(s) ? "iPadOS" : "iOS";
  else if (/Android/i.test(s)) os = "Android";
  else if (/Mac OS X/i.test(s)) os = "macOS";
  else if (/Linux/i.test(s)) os = "Linux";

  let deviceType: ParsedUa["deviceType"] = "desktop";
  if (/iPad/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s))) deviceType = "tablet";
  else if (/Mobi|iPhone|iPod|Android.*Mobile/i.test(s)) deviceType = "mobile";
  else if (/SmartTV|TV|AppleTV|CrKey|Roku/i.test(s)) deviceType = "tv";
  else if (/bot|crawler|spider/i.test(s)) deviceType = "other";

  return { browser, os, deviceType };
}

export function deviceNameFor(ua: ParsedUa): string {
  if (ua.deviceType === "mobile") return `${ua.os} утас`;
  if (ua.deviceType === "tablet") return `${ua.os} таблет`;
  if (ua.deviceType === "tv") return `${ua.os} TV`;
  if (ua.os === "Windows 10/11") return "Windows компьютер";
  if (ua.os === "macOS") return "Mac компьютер";
  if (ua.os === "Linux") return "Linux компьютер";
  return `${ua.browser} төхөөрөмж`;
}
