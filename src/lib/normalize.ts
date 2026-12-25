/**
 * Монгол кирилл хайлтын normalization.
 * - Case-insensitive (locale-аас үл хамааран)
 * - NFD → combining marks хасалт
 * - ё → е, й → и (хайлтын тэгшитгэл; ө, ү-г хадгална — утга ялгаатай)
 * - Илүү зай, цэг таслалыг жигдэрүүлнэ
 */
export function normalizeSearch(input: string | null | undefined): string {
  return (input ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/й/g, "и")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Хайлтын query-г хэд хэдэн хувилбараар буцаана (ё/е, й/и хувилбар). */
export function searchVariants(input: string): string[] {
  const base = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (!base) return [];
  const set = new Set<string>([base]);
  set.add(base.replace(/ё/g, "е").replace(/й/g, "и"));
  set.add(base.replace(/е/g, "ё"));
  return Array.from(set);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Утасны дугаарыг E.164 хэлбэрт ойртуулна: 8 оронтой бол +976. */
export function normalizePhone(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, "");
  let value = digits;
  if (value.startsWith("00")) value = "+" + value.slice(2);
  if (!value.startsWith("+")) {
    if (/^\d{8}$/.test(value)) value = "+976" + value;
    else return null;
  }
  if (!/^\+976\d{8}$/.test(value)) return null;
  return value;
}

export function isValidPhone(phone: string): boolean {
  return normalizePhone(phone) !== null;
}

export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return "—";
  const m = phone.match(/^\+976(\d{4})(\d{4})$/);
  return m ? `${m[1]}-${m[2]}` : phone;
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

export function slugify(input: string): string {
  const map: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "i",
    к: "k", л: "l", м: "m", н: "n", о: "o", ө: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
    ү: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  };
  const ascii = input
    .toLowerCase()
    .split("")
    .map((c) => map[c] ?? c)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return ascii || "item";
}
