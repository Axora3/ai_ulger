import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { requireUser } from "@/server/auth";
import { revokeDevice } from "@/server/services/auth-service";
import { AppError } from "@/server/errors";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    const { id } = await ctx.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("DEVICE_NOT_FOUND", 404);
    const db = await getDb();
    await revokeDevice(db, auth.user.id, id, "USER_REMOVED");
    return ok({ revoked: true });
  } catch (err) {
    return fail(err);
  }
}
