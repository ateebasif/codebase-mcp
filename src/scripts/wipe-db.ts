/**
 * Drops all application tables from PostgreSQL so the next `initSchema` run
 * recreates them with the current EMBED_DIMS / vector vs halfvec rules.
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
      hint: "Run: bun run db:wipe -- --yes  OR  WIPE_DB_CONFIRM=yes bun run db:wipe",
    });
    process.exit(1);
  }

  logger.info("Database target", { databaseUrl: maskDatabaseUrl(config.databaseUrl) });

  const sql = getDb();
  await sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL client_min_messages TO ERROR");
    await tx.unsafe("DROP TABLE IF EXISTS chunk_embeddings CASCADE");
    await tx.unsafe("DROP TABLE IF EXISTS file_chunks CASCADE");
    await tx.unsafe("DROP TABLE IF EXISTS git_embeddings CASCADE");
    await tx.unsafe("DROP TABLE IF EXISTS git_diffs CASCADE");
    await tx.unsafe("DROP TABLE IF EXISTS git_commit_files CASCADE");
    await tx.unsafe("DROP TABLE IF EXISTS git_commits CASCADE");
    await tx.unsafe("DROP TABLE IF EXISTS file_index CASCADE");
    await tx.unsafe("DROP TABLE IF EXISTS projects CASCADE");
  });
  logger.info("Wipe complete — tables dropped. Run the server or initSchema, then register_project.");
  await closeDb();
}

void main().catch((e) => {
  logger.error("db:wipe failed", {
    error: e instanceof Error ? e.message : String(e),
    stack: e instanceof Error ? e.stack : undefined,
  });
  process.exit(1);
});
