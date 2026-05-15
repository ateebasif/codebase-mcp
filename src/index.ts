import fs from "node:fs";

import { config } from "@/config";
import { initSchema } from "@/db/schema";
import { getProjectByIdOrName, listProjects, updateProjectGitMeta } from "@/db/registry";
import { checkGitAvailability } from "@/git/detect";
import { indexProject } from "@/indexer/index";
import { isNotionProject } from "@/indexer/notion/project";
import { startWatcher } from "@/indexer/watcher";
import { startServer } from "@/server";
import { logger } from "@/utils/logger";

async function bootstrap() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  await initSchema();

  const projects = await listProjects();
  for (const project of projects) {
    if (!isNotionProject(project)) {
      const git = await checkGitAvailability(project.source_path);
      await updateProjectGitMeta(
        project.id,
        git.gitInstalled && git.isGitRepo && git.hasCommits,
        git.repoRoot,
      );
    }
    const refreshed = await getProjectByIdOrName(project.id);
    if (!refreshed) continue;
    if (config.startupIndex) await indexProject(refreshed, false);
    startWatcher(refreshed);
  }

  await startServer();
  logger.info(`codebase-mcp ready. ${projects.length} projects loaded.`);
}

void bootstrap().catch((error) => {
  logger.error("Startup failed", { error: String(error) });
  process.exit(1);
});
