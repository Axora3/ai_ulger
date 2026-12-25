import { z } from "zod";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { sendAdminNotification } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  audience: z.enum(["ALL", "PREMIUM", "EXPIRED", "USER"]),
  userId: z.string().uuid().optional(),
  title: z.string().min(2).max(200),
  body: z.string().min(2).max(1000),
  link: z.string().max(300).nullable().optional(),
  emailAlso: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    const auth = await requirePermission("notifications.send");
    const body = await readJson(req, schema);
    return ok(await sendAdminNotification(await getDb(), { id: auth.user.id, role: auth.user.role_code }, body));
  } catch (err) {
    return fail(err);
  }
}
