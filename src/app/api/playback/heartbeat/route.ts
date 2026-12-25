import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { heartbeatPlayback } from "@/server/services/playback-service";

const schema = z.object({ playbackSessionId: z.string().uuid() });

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    const body = await readJson(req, schema);
    const db = await getDb();
    const result = await heartbeatPlayback(db, { userId: auth.user.id, deviceId: auth.deviceId, playbackSessionId: body.playbackSessionId });
    return ok(result);
  } catch (err) {
    return fail(err);
  }
}
