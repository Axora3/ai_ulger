import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import { AppError, messageForCode } from "./errors";
import { hashIp } from "./crypto";
import { rateLimit } from "./rate-limit";

export function enforceRateLimit(key: string, limit: number, windowMs: number): void {
  const r = rateLimit(key, limit, windowMs);
  if (!r.ok) throw new AppError("RATE_LIMITED", 429, { retryAfterSeconds: r.retryAfterSeconds });
}

export function ok<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json({ ok: true, data }, init);
}

export function fail(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json(
      { ok: false, error: { code: err.code.split(":")[0], message: messageForCode(err.code), details: err.details ?? null } },
      { status: err.status },
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: messageForCode("VALIDATION_ERROR"),
          details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      },
      { status: 400 },
    );
  }
  console.error("[api] unexpected error:", err);
  return NextResponse.json(
    { ok: false, error: { code: "INTERNAL_ERROR", message: "Серверийн алдаа гарлаа. Дараа нь дахин оролдоно уу." } },
    { status: 500 },
  );
}

export async function readJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError("VALIDATION_ERROR", 400, { reason: "invalid JSON body" });
  }
  return schema.parse(raw);
}

export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "127.0.0.1";
}

export function clientMeta(req: Request): { ip: string; ipHash: string | null; userAgent: string } {
  const ip = clientIp(req);
  const userAgent = req.headers.get("user-agent") ?? "unknown";
  return { ip, ipHash: hashIp(ip), userAgent };
}

export function searchParams(req: Request): URLSearchParams {
  return new URL(req.url).searchParams;
}

export function intParam(value: string | null, fallback: number, min = 1, max = 100): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}
