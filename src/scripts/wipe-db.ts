/**
 * Wipes all application data from PostgreSQL (projects, files, chunks, vectors, git index).
 * Schema, extensions, and indexes stay in place; only rows are removed.
 *
 * Usage:
 *   bun run db:wipe -- --yes
 *   WIPE_DB_CONFIRM=yes bun run db:wipe
 */
import { config } from "@/config";
import { closeDb, getDb } from "@/db/client";
import { logger } from "@/utils/logger";

function maskDatabaseUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = "***";
    return u.toString();
  } catch {
    return "(could not parse DATABASE_URL)";
  }
}

function confirmed(): boolean {
  if (process.argv.includes("--yes")) return true;
  if (process.env.WIPE_DB_CONFIRM === "yes") return true;
  return false;
}

async function main() {
  if (!confirmed()) {
    logger.error("Refusing to wipe (confirmation required)", {
      hint: "Run: bun run db:wipe -- --yes  OR  WIPE_DB_CONFIRM=yes bun run db:wipe"
    });
    process.exit(1);
  }

  logger.info("Database target", { databaseUrl: maskDatabaseUrl(config.databaseUrl) });

  const sql = getDb();
  await sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL client_min_messages TO ERROR");
    await tx`TRUNCATE TABLE projects RESTART IDENTITY CASCADE`;
  });
  logger.info("Wipe complete — re-register projects with register_project when ready.");
  await closeDb();
}

void main().catch((e) => {
  logger.error("db:wipe failed", {
    error: e instanceof Error ? e.message : String(e),
    stack: e instanceof Error ? e.stack : undefined
  });
  process.exit(1);
});
