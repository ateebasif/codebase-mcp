import {
  insertGitCommit,
  listGitCommitHashes,
  upsertGitDiff,
  upsertGitEmbedding
} from "@/db/queries";
import { config } from "@/config";
import type { ProjectRecord } from "@/db/registry";
import { getEmbedder } from "@/embedder/factory";
import { extractDiffForCommit, extractRecentCommits } from "@/git/extractor";
import { embedInBatches } from "@/indexer/embedder";

export async function indexGitHistory(project: ProjectRecord) {
  if (!project.git_repo_root || !project.git_available) return;

  const commits = await extractRecentCommits(project.git_repo_root);
  if (commits.length === 0) return;

  const existingHashes = new Set(await listGitCommitHashes(project.id));
  const newCommits = commits.filter((commit) => !existingHashes.has(commit.hash));
  if (newCommits.length === 0) return;

  const embedder = getEmbedder(project.embed_provider);
  const commitTexts = newCommits.map((c) => `${c.message}\n${c.body ?? ""}`.trim());
  const commitVectors = await embedInBatches(embedder, commitTexts);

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

    if (!config.gitIndexDiffs) continue;
    const diff = await extractDiffForCommit(project.git_repo_root!, c.hash);
    if (diff) {
      await upsertGitDiff(commitId, "__full_commit__", diff);
    }
  }
}
