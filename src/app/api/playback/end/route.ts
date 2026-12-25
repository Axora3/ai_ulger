import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { endPlayback } from "@/server/services/playback-service";

const schema = z.object({
  playbackSessionId: z.string().uuid(),
  reason: z.enum(["USER_STOP", "PAGE_UNLOAD", "ENDED"]).optional(),
});

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    const body = await readJson(req, schema);
    const db = await getDb();
    const result = await endPlayback(db, { userId: auth.user.id, deviceId: auth.deviceId, playbackSessionId: body.playbackSessionId, reason: body.reason });
    return ok(result);
  } catch (err) {
    return fail(err);
  }
}
