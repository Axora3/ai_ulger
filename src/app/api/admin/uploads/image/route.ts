import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { AppError } from "@/server/errors";
import { fail, ok } from "@/server/http";
import { detectImageMime, putWebImage } from "@/server/storage";
import { writeAudit } from "@/server/audit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const FOLDERS = ["posters", "backdrops", "banners", "misc"] as const;

export async function POST(req: Request) {
  try {
    const auth = await requirePermission("movies.write");
    const sp = new URL(req.url).searchParams;
    const folder = (sp.get("folder") ?? "misc") as (typeof FOLDERS)[number];
    if (!FOLDERS.includes(folder)) throw new AppError("VALIDATION_ERROR", 400, { field: "folder" });
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") throw new AppError("INVALID_IMAGE", 400, { reason: "file field required" });
    if (file.size > MAX_IMAGE_BYTES) throw new AppError("UPLOAD_TOO_LARGE", 413);
    const buf = Buffer.from(await file.arrayBuffer());
    const mime = detectImageMime(buf);
    if (!mime) throw new AppError("INVALID_IMAGE", 400, { reason: "jpeg/png/webp only" });
    const stored = await putWebImage(folder, buf, mime);
    await writeAudit(await getDb(), { actorId: auth.user.id, actorRole: auth.user.role_code, action: "IMAGE_UPLOADED", entityType: "file", entityId: stored.key, summary: `Зураг байршуулав (${folder})`, after: { url: stored.url, sizeBytes: buf.length, mime } });
    return ok(stored, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
