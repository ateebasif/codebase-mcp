/**
 * Run a full or incremental index for an existing project id (slug from register_project).
 *
 * Usage:
 *   bun src/scripts/reindex-project.ts docs-test --full
 */
import { closeDb } from "@/db/client";
import { getProjectByIdOrName } from "@/db/registry";
import { initSchema } from "@/db/schema";
import { indexProject } from "@/indexer/index";
import { logger } from "@/utils/logger";

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  const full = process.argv.includes("--full");
  const id = args.find((a) => !a.startsWith("--")) ?? "docs-test";

  await initSchema();
  const project = await getProjectByIdOrName(id);
  if (!project) {
    logger.error("Project not found", { id });
    process.exit(1);
  }

  await indexProject(project, full);
  logger.info("Reindex finished", { id: project.id, full });
}

void main()
  .catch((e) => {
    logger.error("reindex-project failed", { error: String(e) });
    process.exit(1);
  })
  .finally(() => closeDb());
