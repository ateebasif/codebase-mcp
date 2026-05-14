/**
 * Smoke test: after indexing, resolve a document path and read indexed chunks.
 * Run: bun run verify:document-retrieval [absolute_source_path]
 * Requires: Postgres, Ollama, and at least one .pdf / .docx / .pptx under the project root.
 */
import path from "node:path";

import { closeDb, getDb } from "@/db/client";
import {
  getProjectByIdOrName,
  listIndexedDocumentChunks,
  removeProject,
  resolveIndexedDocumentPath,
  updateProjectGitMeta,
  upsertProject,
} from "@/db/registry";
import { initSchema } from "@/db/schema";
import { checkGitAvailability } from "@/git/detect";
import { indexProject } from "@/indexer/index";
import { config } from "@/config";
import { logger } from "@/utils/logger";

const PROJECT_ID = "rag-mcp-doc-verify";
const PROJECT_NAME = "Rag MCP Doc Verify";

async function main() {
  const root = path.resolve(process.argv[2] ?? process.cwd());

  await initSchema();

  const existing = await getProjectByIdOrName(PROJECT_ID);
  if (existing) {
    await removeProject(PROJECT_ID);
    logger.info("Removed existing doc verify project", { id: PROJECT_ID });
  }

  await upsertProject({
    id: PROJECT_ID,
    name: PROJECT_NAME,
    source_path: root,
    embed_provider: "ollama",
    embed_model: config.embedModel,
    embed_dims: config.embedDims,
    git_available: false,
    git_repo_root: null,
  });

  let project = (await getProjectByIdOrName(PROJECT_ID))!;
  const git = await checkGitAvailability(project.source_path);
  await updateProjectGitMeta(project.id, git.gitInstalled && git.isGitRepo && git.hasCommits, git.repoRoot);
  project = (await getProjectByIdOrName(PROJECT_ID))!;

  logger.info("Indexing (full) for document verify", { root, project: project.id });
  await indexProject(project, true);

  const sql = getDb();
  const docRow = await sql`
    SELECT path FROM file_index
    WHERE project_id = ${PROJECT_ID}
      AND (
        LOWER(path) LIKE '%.pdf'
        OR LOWER(path) LIKE '%.docx'
        OR LOWER(path) LIKE '%.pptx'
      )
    ORDER BY path
    LIMIT 1
  `;
  const docPath = docRow[0] ? String((docRow[0] as { path: string }).path) : null;
  if (!docPath) {
    logger.info("No indexed PDF/DOCX/PPTX in project — document verify skipped (not a failure).", {
      root,
    });
    await closeDb();
    return;
  }

  const base = path.basename(docPath);
  const resolved = await resolveIndexedDocumentPath(PROJECT_ID, base);
  if (resolved.status !== "ok" || resolved.path !== docPath) {
    logger.error("resolveIndexedDocumentPath mismatch", { docPath, base, resolved });
    process.exitCode = 1;
    await closeDb();
    return;
  }

  const chunks = await listIndexedDocumentChunks(PROJECT_ID, docPath, {
    chunkOrdinalStart: 1,
    chunkOrdinalEnd: 5,
  });
  if (chunks.length === 0) {
    logger.error("Expected at least one chunk for document", { docPath });
    process.exitCode = 1;
    await closeDb();
    return;
  }

  const headerOk = chunks[0]!.content.startsWith("// Project:");
  logger.info("Document read smoke OK", {
    docPath,
    chunkCount: chunks.length,
    headerOk,
    prefix: chunks[0]!.content.slice(0, 120),
  });
  if (!headerOk) process.exitCode = 1;

  await closeDb();
}

void main().catch((e) => {
  logger.error("verify-document-retrieval failed", { error: String(e) });
  process.exit(1);
});
