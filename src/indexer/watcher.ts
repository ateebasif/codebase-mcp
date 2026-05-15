import chokidar from "chokidar";

import { config } from "@/config";
import type { ProjectRecord } from "@/db/registry";
import { isNotionProject } from "@/indexer/notion/project";
import { indexProject } from "@/indexer/index";
import { logger } from "@/utils/logger";

const watchers = new Map<string, chokidar.FSWatcher>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function startWatcher(project: ProjectRecord) {
  if (!config.watchEnabled) return;
  if (isNotionProject(project)) return;
  if (watchers.has(project.id)) return;

  const watcher = chokidar.watch(project.source_path, { ignoreInitial: true, ignored: ["**/.git/**", "**/node_modules/**"] });
  const trigger = () => {
    const existing = timers.get(project.id);
    if (existing) clearTimeout(existing);
    timers.set(
      project.id,
      setTimeout(() => {
        void indexProject(project, false).catch((error) => {
          logger.warn("Incremental reindex failed", { project: project.id, error: String(error) });
        });
      }, config.watchDebounceMs)
    );
  };

  watcher.on("add", trigger).on("change", trigger).on("unlink", trigger);
  watchers.set(project.id, watcher);
}

export async function stopAllWatchers() {
  for (const watcher of watchers.values()) {
    await watcher.close();
  }
  watchers.clear();
}
