import { z } from "zod";
import { getDb } from "@/server/db";
import { clientMeta, enforceRateLimit, fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { authorizePlayback } from "@/server/services/playback-service";

const schema = z.object({
  movieId: z.string().uuid(),
  episodeId: z.string().uuid().optional().nullable(),
  takeover: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    enforceRateLimit(`playback-auth:${auth.user.id}`, 60, 60_000);
    const body = await readJson(req, schema);
    const meta = clientMeta(req);
    const db = await getDb();
    const result = await authorizePlayback(db, {
      userId: auth.user.id,
      deviceId: auth.deviceId,
      userSessionId: auth.sessionId,
      movieId: body.movieId,
      episodeId: body.episodeId ?? null,
      takeover: body.takeover ?? false,
      ipHash: meta.ipHash,
      userAgent: meta.userAgent,
    });
    return ok(result, { status: result.blocked ? 409 : 200 });
  } catch (err) {
    return fail(err);
  }
}
