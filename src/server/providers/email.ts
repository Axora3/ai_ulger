import { emailConfigured } from "../env";

export type SendResult = { status: "SENT" } | { status: "NOT_CONFIGURED"; reason: string };

/**
 * Имэйл provider abstraction.
 * Тохируулаагүй үед илгээсэн мэт дүр эсгэхгүй — NOT_CONFIGURED буцаана.
 * Одоогоор Resend API (EMAIL_PROVIDER=resend) дэмжинэ.
 */
export async function sendEmail(input: { to: string; subject: string; text: string }): Promise<SendResult> {
  if (!emailConfigured()) return { status: "NOT_CONFIGURED", reason: "EMAIL_PROVIDER тохируулаагүй" };
  const provider = process.env.EMAIL_PROVIDER;
  if (provider === "resend") {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.EMAIL_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [input.to], subject: input.subject, text: input.text }),
      });
      if (!res.ok) return { status: "NOT_CONFIGURED", reason: `Email provider error ${res.status}` };
      return { status: "SENT" };
    } catch {
      return { status: "NOT_CONFIGURED", reason: "Email provider unreachable" };
    }
  }
  return { status: "NOT_CONFIGURED", reason: `EMAIL_PROVIDER=${provider} дэмжигдээгүй` };
}
