import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { requireUser } from "@/server/auth";
import { listOwnGiftCodes } from "@/server/services/account-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await requireUser();
    const db = await getDb();
    return ok({ gifts: await listOwnGiftCodes(db, auth.user.id) });
  } catch (err) {
    return fail(err);
  }
}
