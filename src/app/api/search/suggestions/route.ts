import { getDb } from "@/server/db";
import { enforceRateLimit, fail, ok } from "@/server/http";
import { getSearchSuggestions } from "@/server/services/catalog-service";
import { clientMeta } from "@/server/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const meta = clientMeta(req);
    enforceRateLimit(`suggest:${meta.ip}`, 120, 60_000);
    const q = new URL(req.url).searchParams.get("q") ?? "";
    const db = await getDb();
    const items = await getSearchSuggestions(db, q.slice(0, 60), 6);
    return ok({ suggestions: items }, { headers: { "Cache-Control": "public, max-age=15" } });
  } catch (err) {
    return fail(err);
  }
}
