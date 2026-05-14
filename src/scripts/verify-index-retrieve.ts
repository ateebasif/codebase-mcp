/**
 * One-shot verification: register a project, full index, DB spot-check, retrieve().
 * Run from repo root: bun src/scripts/verify-index-retrieve.ts [absolute_source_path]
 * Requires: Postgres (DATABASE_URL), Ollama (embeddings).
 */
import path from "node:path";

import { closeDb, getDb } from "@/db/client";
import { getProjectByIdOrName, removeProject, updateProjectGitMeta, upsertProject } from "@/db/registry";
import { initSchema } from "@/db/schema";
import { checkGitAvailability } from "@/git/detect";
import { indexProject } from "@/indexer/index";
import { retrieve } from "@/retriever/index";
import { config } from "@/config";
import { logger } from "@/utils/logger";

const PROJECT_ID = "rag-mcp-verify";
const PROJECT_NAME = "Rag MCP Verify";

async function main() {
  const root = path.resolve(process.argv[2] ?? process.cwd());

  await initSchema();

  const existing = await getProjectByIdOrName(PROJECT_ID);
  if (existing) {
    await removeProject(PROJECT_ID);
    logger.info("Removed existing verify project", { id: PROJECT_ID });
  }

  await upsertProject({
    id: PROJECT_ID,
    name: PROJECT_NAME,
    source_path: root,
    embed_provider: "ollama",
    embed_model: config.embedModel,
    embed_dims: config.embedDims,
    git_available: false,
    git_repo_root: null
  });

  let project = (await getProjectByIdOrName(PROJECT_ID))!;
  const git = await checkGitAvailability(project.source_path);
  await updateProjectGitMeta(project.id, git.gitInstalled && git.isGitRepo && git.hasCommits, git.repoRoot);
  project = (await getProjectByIdOrName(PROJECT_ID))!;

  logger.info("Indexing (full)", { root, project: project.id });
  await indexProject(project, true);

  const sql = getDb();
  const sample = await sql`
    SELECT c.content, f.path, f.exports, f.summary
    FROM file_chunks c
    JOIN file_index f ON f.id = c.file_id
    WHERE c.project_id = ${PROJECT_ID}
    ORDER BY c.id ASC
    LIMIT 1
  `;
  const row = sample[0] as
    | { content: string; path: string; exports: string[] | null; summary: string | null }
    | undefined;
  if (!row) {
    logger.error("No chunks found after index");
    process.exitCode = 1;
    await closeDb();
    return;
  }

  const headerOk = row.content.startsWith("// Project:");
  logger.info("Sample chunk", {
    path: row.path,
    headerOk,
    contentPrefix: row.content.slice(0, 200),
    exportsCount: row.exports?.length ?? 0
  });
  if (!headerOk) process.exitCode = 1;

  const q = "buildChunkEmbedContent context header chunker";
  const out = await retrieve(PROJECT_ID, q, { topK: 4 });
  logger.info("Retrieve spot-check", {
    context_prefix: out.context_prefix.slice(0, 120),
    hits: out.code.length,
    first_path_display: out.code[0]?.path_display,
    first_content_prefix: out.code[0]?.content?.slice(0, 160)
  });

  await closeDb();
}

void main().catch((e) => {
  logger.error("verify-index-retrieve failed", { error: String(e) });
  process.exit(1);
});
