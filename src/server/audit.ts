import type { Db } from "./db";

export type AuditInput = {
  actorId: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary?: string | null;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  correlationId?: string | null;
};

function trimState(state: unknown): string | null {
  if (state === undefined || state === null) return null;
  // Sensitive талбаруудыг audit log-д хэзээ ч хадгалахгүй.
  const redactKeys = ["password", "password_hash", "token", "token_hash", "credential_hash", "totp_secret", "totp_secret_enc", "receipt", "bank_transaction_ref"];
  const replacer = (key: string, value: unknown) => (redactKeys.includes(key) ? "[REDACTED]" : value);
  try {
    return JSON.stringify(state, replacer).slice(0, 4000);
  } catch {
    return null;
  }
}

export async function writeAudit(db: Db, input: AuditInput): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs(actor_id, actor_role, action, entity_type, entity_id, summary, reason, before_state, after_state, correlation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,
    [
      input.actorId,
      input.actorRole ?? null,
      input.action,
      input.entityType,
      input.entityId ?? null,
      input.summary ?? null,
      input.reason ?? null,
      trimState(input.before),
      trimState(input.after),
      input.correlationId ?? null,
    ],
  );
}

export async function recordSecurityEvent(
  db: Db,
  input: { userId?: string | null; eventType: string; severity?: "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"; ipHash?: string | null; userAgent?: string | null; meta?: Record<string, unknown> },
): Promise<void> {
  await db.query(
    `INSERT INTO security_events(user_id, event_type, severity, ip_hash, user_agent, meta) VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [input.userId ?? null, input.eventType, input.severity ?? "INFO", input.ipHash ?? null, input.userAgent?.slice(0, 300) ?? null, JSON.stringify(input.meta ?? {})],
  );
}

export async function recordOperationalEvent(
  db: Db,
  input: { level?: "DEBUG" | "INFO" | "WARN" | "ERROR" | "CRITICAL"; event: string; message?: string; correlationId?: string | null; meta?: Record<string, unknown> },
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO operational_events(level, event, message, correlation_id, meta) VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [input.level ?? "INFO", input.event, input.message?.slice(0, 1000) ?? null, input.correlationId ?? null, JSON.stringify(input.meta ?? {})],
    );
  } catch {
    // monitoring write нь үндсэн үйлдлийг унагах ёсгүй
  }
}
