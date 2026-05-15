import {
  insertGitCommit,
  listGitCommitHashes,
  upsertGitDiff,
  upsertGitEmbedding
} from "@/db/queries";
import { config } from "@/config";
import type { ProjectRecord } from "@/db/registry";
import { isNotionProject } from "@/indexer/notion/project";
import { getEmbedder } from "@/embedder/factory";
import { extractDiffForCommit, extractRecentCommits } from "@/git/extractor";
import { embedInBatches } from "@/indexer/embedder";
import { logger } from "@/utils/logger";

export async function indexGitHistory(project: ProjectRecord) {
  if (isNotionProject(project)) return;
  if (!project.git_repo_root || !project.git_available) return;

  const commits = await extractRecentCommits(project.git_repo_root);
  if (commits.length === 0) return;

  const existingHashes = new Set(await listGitCommitHashes(project.id));
  const newCommits = commits.filter((commit) => !existingHashes.has(commit.hash));
  if (newCommits.length === 0) return;

  if (config.indexProgressLog) {
    logger.info("index.git_commits", {
      project: project.id,
      newCommits: newCommits.length,
      scanLimit: config.gitMaxCommits,
    });
  }

  const embedder = getEmbedder(project.embed_provider);
  const commitTexts = newCommits.map((c) => `${c.message}\n${c.body ?? ""}`.trim());
  const commitVectors = await embedInBatches(embedder, commitTexts);

  const progressEvery = 25;
  for (let i = 0; i < newCommits.length; i++) {
    const c = newCommits[i];
    const commitId = await insertGitCommit(project.id, {
      hash: c.hash,
      short_hash: c.short_hash,
      author: c.author,
      committed_at: c.committed_at,
      message: c.message,
      body: c.body ?? ""
    });

    await upsertGitEmbedding(project.id, "commit", commitId, commitVectors[i]);

    if (config.gitIndexDiffs) {
      const diff = await extractDiffForCommit(project.git_repo_root!, c.hash);
      if (diff) {
        await upsertGitDiff(commitId, "__full_commit__", diff);
      }
    }

    if (config.indexProgressLog && (i + 1) % progressEvery === 0) {
      logger.info("index.git_progress", {
        project: project.id,
        commitsDone: i + 1,
        commitsTotal: newCommits.length,
      });
    }
  }

  if (config.indexProgressLog) {
    logger.info("index.git_done", { project: project.id, commitsIndexed: newCommits.length });
  }
}
