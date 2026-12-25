import { getDb } from "../src/server/db";
import { migrate } from "../src/server/migrate";

async function main() {
  const db = await getDb();
  const result = await migrate(db);
  console.log(`Migrations applied: ${result.applied.join(", ") || "none"} | skipped: ${result.skipped.join(", ") || "none"}`);
  await db.close();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
