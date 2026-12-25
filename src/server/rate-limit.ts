type Bucket = { count: number; resetAt: number };

const g = globalThis as unknown as { __ulgerRateBuckets?: Map<string, Bucket> };
const buckets: Map<string, Bucket> = (g.__ulgerRateBuckets ??= new Map());

export type RateLimitResult = { ok: boolean; remaining: number; retryAfterSeconds: number };

/**
 * Fixed-window rate limiter. Нэг process-ийн санах ойд ажиллана.
 * Олон instance бүхий production-д Redis/Upstash зэрэг shared store шаардлагатай (docs/SECURITY_MODEL.md).
 */
export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count += 1;
  if (buckets.size > 10_000) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }
  const ok = b.count <= limit;
  return { ok, remaining: Math.max(0, limit - b.count), retryAfterSeconds: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
}

export function resetRateLimit(key?: string): void {
  if (key) buckets.delete(key);
  else buckets.clear();
}
