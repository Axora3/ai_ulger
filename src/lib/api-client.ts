/** Client-side API helper. Server-ийн хариултын нэгдсэн хэлбэр: {ok:true,data} | {ok:false,error:{code,message,details}}. */

export type ApiFailure = {
  ok: false;
  status: number;
  code: string;
  message: string;
  details?: unknown;
};

export type ApiSuccess<T> = { ok: true; status: number; data: T };

export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

type CallOptions = {
  method?: string;
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

const NETWORK_ERROR = "Сервертэй холбогдож чадсангүй. Интернэт холболтоо шалгаад дахин оролдоно уу.";

export async function apiCall<T = unknown>(url: string, opts: CallOptions = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { Accept: "application/json", ...(opts.headers ?? {}) };
  let body = opts.body;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? (body !== undefined ? "POST" : "GET"),
      headers,
      body,
      signal: opts.signal,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch (err) {
    if ((err as { name?: string })?.name === "AbortError") {
      return { ok: false, status: 0, code: "ABORTED", message: "Хүсэлт цуцлагдлаа." };
    }
    return { ok: false, status: 0, code: "NETWORK_ERROR", message: NETWORK_ERROR };
  }
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  const obj = payload as { ok?: boolean; data?: T; error?: { code?: string; message?: string; details?: unknown } } | null;
  if (res.ok && obj?.ok) {
    return { ok: true, status: res.status, data: obj.data as T };
  }
  return {
    ok: false,
    status: res.status,
    code: obj?.error?.code ?? (res.status === 401 ? "UNAUTHENTICATED" : "INTERNAL_ERROR"),
    message: obj?.error?.message ?? "Алдаа гарлаа. Дахин оролдоно уу.",
    details: obj?.error?.details,
  };
}

/** Зөвхөн амжилттай хариултын data-г буцаана; алдаа гарвал ApiFailure-г шиднэ. */
export async function apiData<T = unknown>(url: string, opts: CallOptions = {}): Promise<T> {
  const r = await apiCall<T>(url, opts);
  if (!r.ok) {
    const err = new Error(r.message) as Error & { code?: string; details?: unknown; status?: number };
    err.code = r.code;
    err.details = r.details;
    err.status = r.status;
    throw err;
  }
  return r.data;
}

export function isSafeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  return next;
}

export function newIdempotencyKey(prefix = "web"): string {
  const rnd = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${rnd}`.slice(0, 80);
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return "Алдаа гарлаа. Дахин оролдоно уу.";
}
