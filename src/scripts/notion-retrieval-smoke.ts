/**
 * Run semantic retrieval smoke queries against an indexed Notion project.
 * Usage: bun src/scripts/notion-retrieval-smoke.ts [project_id_or_slug]
 */
import { closeDb, getDb } from "@/db/client";
import { getProjectByIdOrName } from "@/db/registry";
import { initSchema } from "@/db/schema";
import { retrieve } from "@/retriever/index";
import { logger } from "@/utils/logger";

const DEFAULT_PROJECT = "lunedi-members-club-library";

const QUERIES = [
  "Brand is the moat and competitive differentiation",
  "How to read P&L profit and loss statement",
  "increase profit margin CM1 CM2 marketing",
  "Lunedi MCP build guide integration",
  "Is networking useful for business growth",
  // Resource Library / database-row smoke (after reindex with link_to_page fix)
  "How to Build User Personas SOP template marketing",
  "Affiliate Marketing Agreement legal FTC disclosure",
  "weekly leadership check-in template scorecard",
];

async function main() {
  const projectId = process.argv[2]?.trim() || DEFAULT_PROJECT;

  await initSchema();
  const project = await getProjectByIdOrName(projectId);
  if (!project) {
    logger.error("Project not found", { projectId });
    process.exit(1);
  }

  const sql = getDb();
  const counts = await sql`
    SELECT
      (SELECT COUNT(*)::int FROM file_index WHERE project_id = ${project.id}) AS files,
      (SELECT COUNT(*)::int FROM file_chunks WHERE project_id = ${project.id}) AS chunks
  `;
  const row = counts[0] as { files: number; chunks: number };
  logger.info("DB counts before queries", {
    project: project.id,
    files: row.files,
    chunks: row.chunks,
  });

  if (row.files === 0 || row.chunks === 0) {
    logger.error("No indexed content — register/reindex first");
    process.exit(1);
  }

  for (const q of QUERIES) {
    const out = await retrieve(project.id, q, { topK: 3 });
    logger.info("retrieve.query", { query: q });
    for (let i = 0; i < out.code.length; i++) {
      const hit = out.code[i]!;
      logger.info("retrieve.hit", {
        rank: i + 1,
        distance: hit.distance,
        path_display: hit.path_display,
        content_preview: hit.content.replace(/\s+/g, " ").slice(0, 280),
      });
    }
    if (out.code.length === 0) {
      logger.warn("retrieve.empty", { query: q });
    }
  }

  await closeDb();
}

void main().catch((e) => {
  logger.error("notion-retrieval-smoke failed", { error: String(e) });
  process.exit(1);
});
