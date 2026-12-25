import { smsConfigured } from "../env";
import type { SendResult } from "./email";

/**
 * SMS provider abstraction. Бодит provider тохируулаагүй үед OTP илгээхгүй,
 * ямар нэг universal код ашиглахгүй — NOT_CONFIGURED буцаана.
 */
export async function sendSms(_input: { to: string; text: string }): Promise<SendResult> {
  if (!smsConfigured()) return { status: "NOT_CONFIGURED", reason: "SMS_PROVIDER тохируулаагүй" };
  // Бодит SMS provider-ийн integration нь эзэмшигчийн бүртгэл/API key шаарддаг тул
  // одоогоор зөвхөн abstraction бэлэн. Тохируулсан ч илгээлтийг амжилттай гэж худалдахгүй.
  return { status: "NOT_CONFIGURED", reason: "SMS provider implementation pending" };
}

export function isSmsAvailable(): boolean {
  return false;
}
