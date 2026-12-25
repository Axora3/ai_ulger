import { getDb } from "@/server/db";
import { fail, ok } from "@/server/http";
import { requireUser } from "@/server/auth";
import { listDevices, publicDevice } from "@/server/services/auth-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await requireUser();
    const db = await getDb();
    const devices = await listDevices(db, auth.user.id);
    return ok({ devices: devices.map((d) => publicDevice(d, auth.deviceId)), limit: 2 });
  } catch (err) {
    return fail(err);
  }
}
