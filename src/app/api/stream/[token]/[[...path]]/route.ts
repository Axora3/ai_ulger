import { fail } from "@/server/http";
import { AppError } from "@/server/errors";
import { getStreamObject } from "@/server/stream";

export const dynamic = "force-dynamic";

/** HLS master/variant playlist, segment, subtitle. Token нь гарын үсэг + DB session/lease-ээр segment бүрд шалгагдана. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string; path?: string[] }> }) {
  try {
    const { token, path } = await ctx.params;
    const result = await getStreamObject(token, path ?? []);
    if (result === "INVALID_TOKEN") throw new AppError("PLAYBACK_TOKEN_INVALID", 401);
    if (result === "INVALID_PATH") throw new AppError("VALIDATION_ERROR", 400, { reason: "invalid stream path" });
    if (result === "NOT_FOUND") throw new AppError("NOT_FOUND", 404);
    const object = result.ok ? result : null;
    if (!object) throw new AppError("NOT_FOUND", 404);
    const isPlaylist = object.relative.endsWith(".m3u8");
    return new Response(object.body, {
      status: 200,
      headers: {
        "Content-Type": object.contentType,
        "Content-Length": String(object.body.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        ...(isPlaylist ? { "Access-Control-Allow-Origin": "same-origin" } : {}),
      },
    });
  } catch (err) {
    return fail(err);
  }
}
