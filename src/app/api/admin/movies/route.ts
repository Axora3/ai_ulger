import crypto from "node:crypto";
import { requirePermission } from "@/server/auth";
import { getDb } from "@/server/db";
import { fail, intParam, ok, readJson, searchParams } from "@/server/http";
import { movieSchema } from "@/server/admin-validation";
import { createMovie, listAdminMovies } from "@/server/services/admin-service";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requirePermission("movies.read");
    const db = await getDb();
    const sp = searchParams(req);
    const page = intParam(sp.get("page"), 1, 1, 10000);
    const pageSize = intParam(sp.get("pageSize"), 25, 1, 100);
    return ok({ ...(await listAdminMovies(db, { q: sp.get("q")?.trim() || undefined, status: sp.get("status") || undefined, limit: pageSize, offset: (page - 1) * pageSize })), page, pageSize });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requirePermission("movies.write");
    const body = await readJson(req, movieSchema);
    const db = await getDb();
    const movie = await createMovie(db, { id: auth.user.id, role: auth.user.role_code }, body, req.headers.get("x-request-id") ?? crypto.randomUUID());
    return ok(movie, { status: 201 });
  } catch (err) {
    return fail(err);
  }
}
