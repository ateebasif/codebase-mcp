/**
 * Smoke test: index a Notion root page and run one retrieve query.
 * Run: NOTION_API_KEY=... NOTION_TEST_PAGE_ID=... bun src/scripts/verify-notion-index.ts
 * Requires: Postgres, Ollama (embeddings), Notion integration access to the page.
 */
import { closeDb, getDb } from "@/db/client";
import { getProjectByIdOrName, removeProject, upsertProject } from "@/db/registry";
import { initSchema } from "@/db/schema";
import { config } from "@/config";
import { indexProject } from "@/indexer/index";
import { retrieve } from "@/retriever/index";
import { logger } from "@/utils/logger";

const PROJECT_ID = "rag-mcp-notion-verify";
const PROJECT_NAME = "Rag MCP Notion Verify";

async function main() {
  const pageId = process.env.NOTION_TEST_PAGE_ID?.trim();
  if (!config.notionApiKey) {
    logger.info("NOTION_API_KEY not set — notion verify skipped (not a failure).");
    return;
  }
  if (!pageId) {
    logger.info("NOTION_TEST_PAGE_ID not set — notion verify skipped (not a failure).");
    return;
  }

  await initSchema();

  const existing = await getProjectByIdOrName(PROJECT_ID);
  if (existing) {
    await removeProject(PROJECT_ID);
    logger.info("Removed existing notion verify project", { id: PROJECT_ID });
  }

  await upsertProject({
    id: PROJECT_ID,
    name: PROJECT_NAME,
    source_path: `notion::${pageId}`,
    embed_provider: "ollama",
    embed_model: config.embedModel,
    embed_dims: config.embedDims,
    git_available: false,
    git_repo_root: null,
  });

  const project = (await getProjectByIdOrName(PROJECT_ID))!;
  logger.info("Indexing Notion project (full)", { pageId, project: project.id });
  await indexProject(project, true);

  const sql = getDb();
  const counts = await sql`
    SELECT COUNT(*)::int AS files
    FROM file_index
    WHERE project_id = ${PROJECT_ID}
  `;
  const fileCount = Number((counts[0] as { files: number } | undefined)?.files ?? 0);
  if (fileCount === 0) {
    logger.error("No Notion pages indexed");
    process.exitCode = 1;
    await closeDb();
    return;
  }

  const sample = await sql`
    SELECT c.content, f.path, f.summary
    FROM file_chunks c
    JOIN file_index f ON f.id = c.file_id
    WHERE c.project_id = ${PROJECT_ID}
    ORDER BY c.id ASC
    LIMIT 1
  `;
  const row = sample[0] as { content: string; path: string; summary: string | null } | undefined;
  const headerOk = row?.content.startsWith("// Project:") ?? false;
  logger.info("Notion sample chunk", {
    fileCount,
    path: row?.path,
    summary: row?.summary,
    headerOk,
    contentPrefix: row?.content.slice(0, 200),
  });
  if (!headerOk) process.exitCode = 1;

  const out = await retrieve(PROJECT_ID, "overview summary", { topK: 4 });
  logger.info("Notion retrieve spot-check", {
    hits: out.code.length,
    first_path_display: out.code[0]?.path_display,
  });

  await closeDb();
}

void main().catch((e) => {
  logger.error("verify-notion-index failed", { error: String(e) });
  process.exit(1);
});
