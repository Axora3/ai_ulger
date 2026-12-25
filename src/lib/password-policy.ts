/** Нууц үгийн бодлого: 8–128 тэмдэгт, дор хаяж нэг үсэг, нэг тоо. */
export function passwordPolicyError(password: string): "PASSWORD_WEAK" | null {
  if (typeof password !== "string") return "PASSWORD_WEAK";
  if (password.length < 8 || password.length > 128) return "PASSWORD_WEAK";
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return "PASSWORD_WEAK";
  return null;
}
