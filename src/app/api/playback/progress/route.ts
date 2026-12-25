import { z } from "zod";
import { getDb } from "@/server/db";
import { fail, ok, readJson } from "@/server/http";
import { requireUser } from "@/server/auth";
import { getProgress, saveProgress } from "@/server/services/playback-service";

export const dynamic = "force-dynamic";

const schema = z.object({
  movieId: z.string().uuid(),
  episodeId: z.string().uuid().optional().nullable(),
  positionSeconds: z.number().min(0),
  durationSeconds: z.number().min(0),
});

export async function GET(req: Request) {
  try {
    const auth = await requireUser();
    const url = new URL(req.url);
    const movieId = url.searchParams.get("movieId") ?? "";
    const episodeId = url.searchParams.get("episodeId");
    if (!/^[0-9a-f-]{36}$/i.test(movieId)) return ok({ progress: null });
    const db = await getDb();
    return ok({ progress: await getProgress(db, auth.user.id, movieId, episodeId) });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireUser();
    const body = await readJson(req, schema);
    const db = await getDb();
    const progress = await saveProgress(db, auth.user.id, body);
    return ok({ progress });
  } catch (err) {
    return fail(err);
  }
}
