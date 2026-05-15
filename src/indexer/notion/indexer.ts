import { config } from "@/config";
import {
  deleteFileFromProject,
  deleteFilesNotInProject,
  insertChunkEmbeddings,
  listFileHashesForProject,
  replaceFileChunks,
  upsertFileIndex,
} from "@/db/queries";
import type { ProjectRecord } from "@/db/types";
import { getEmbedder } from "@/embedder/factory";
import { buildDocumentResult } from "@/indexer/chunker";
import { buildFileChunkInserts } from "@/indexer/embed-rows";
import { embedInBatches } from "@/indexer/embedder";
import { parseDatabaseRow } from "@/indexer/notion/database";
import { getNotionClient } from "@/indexer/notion/client";
import { parseNotionPage } from "@/indexer/notion/parser";
import { extractNotionRootPageId, notionFilePath } from "@/indexer/notion/project";
import { walkNotionPages } from "@/indexer/notion/walker";
import { logger } from "@/utils/logger";

export { isNotionProject, extractNotionRootPageId } from "@/indexer/notion/project";

export async function indexNotionProject(
  project: ProjectRecord,
  full: boolean,
): Promise<{ indexedFiles: number; indexedChunks: number }> {
  const rootPageId = extractNotionRootPageId(project);
  const embedder = getEmbedder(project.embed_provider);
  const notion = getNotionClient();
  let indexedFiles = 0;
  let indexedChunks = 0;
  const indexStartedAt = Date.now();

  logger.info("notion.index.start", { project: project.id, rootPageId, full });
  logger.info("notion.index.walk_phase", {
    project: project.id,
    note:
      "Listing Notion blocks to discover pages and databases (quiet until walk_complete). Large workspaces can take several minutes.",
  });

  const walkStartedAt = Date.now();
  const pages = await walkNotionPages(rootPageId);
  const walkMs = Date.now() - walkStartedAt;
  const pageEntries = pages.filter((p) => p.type === "page");
  const databaseEntries = pages.filter((p) => p.type === "database");

  logger.info("notion.index.walk_complete", {
    project: project.id,
    durationMs: walkMs,
    entriesTotal: pages.length,
    pagesToIndex: pageEntries.length,
    databasesSeen: databaseEntries.length,
  });

  logger.info("notion.index.pages_found", {
    project: project.id,
    count: pageEntries.length,
  });

  const allPaths = pageEntries.map((p) => notionFilePath(p.pageId));
  const existingFiles = new Map(
    (await listFileHashesForProject(project.id)).map((f) => [f.path, f]),
  );

  await deleteFilesNotInProject(project.id, allPaths);

  let skippedUnchanged = 0;
  for (let i = 0; i < pageEntries.length; i++) {
    const page = pageEntries[i]!;
    const notionPath = notionFilePath(page.pageId);
    const prevFile = existingFiles.get(notionPath);
    const prevHash = prevFile?.hash ?? null;

    if (!full && prevHash === page.lastEditedAt) {
      skippedUnchanged++;
      if (config.indexProgressLog) {
        logger.info("notion.index.page_skip", {
          project: project.id,
          step: i + 1,
          total: pageEntries.length,
          reason: "unchanged",
          breadcrumb: page.breadcrumb,
        });
      }
      continue;
    }

    logger.info("notion.index.page_begin", {
      project: project.id,
      step: i + 1,
      total: pageEntries.length,
      breadcrumb: page.breadcrumb,
    });

    try {
      let blocks = await parseNotionPage(page.pageId, page.breadcrumb);

      if (page.parentDatabaseId) {
        const pageObj = await notion.pages.retrieve({ page_id: page.pageId });
        if ("properties" in pageObj) {
          const rowBlock = await parseDatabaseRow(
            page.pageId,
            pageObj.properties as Record<string, unknown>,
            page.breadcrumb,
            0,
          );
          if (rowBlock.content.trim()) {
            blocks = [rowBlock, ...blocks];
          }
        }
      }

      if (page.parentDatabaseId) {
        blocks.unshift({
          content:
            `Notion resource library database row.\nPrimary title: ${page.title}\nBreadcrumb: ${page.breadcrumb}\nExternal document bodies (for example Google Docs linked from a Link column) are not fetched—only Notion properties and page body blocks below.`,
          name: "resource-row-context",
          line_start: 0,
          line_end: 0,
        });
      }

      if (blocks.length === 0) {
        await deleteFileFromProject(project.id, notionPath);
        continue;
      }

      const { chunks, metadata } = buildDocumentResult(blocks, page.breadcrumb, "section");

      if (chunks.length === 0) {
        await deleteFileFromProject(project.id, notionPath);
        continue;
      }

      const breadcrumbTags = page.breadcrumb
        .split(" > ")
        .map((s) => s.toLowerCase().trim())
        .filter(Boolean);

      const fileId = await upsertFileIndex(project.id, notionPath, "notion", 0, page.lastEditedAt, {
        summary: page.breadcrumb,
        exports: [],
        imports: [],
        tags: [...metadata.tags, ...breadcrumbTags],
      });

      const rowsForDb = buildFileChunkInserts(
        {
          projectName: project.name,
          projectSummary: project.summary ?? null,
          relPath: page.breadcrumb,
          fileSummary: page.breadcrumb,
        },
        chunks,
      );

      const chunkIds = await replaceFileChunks(project.id, fileId, rowsForDb);

      const vectors = await embedInBatches(
        embedder,
        rowsForDb.map((c) => c.content),
      );

      for (let i = 0; i < vectors.length; i++) {
        const v = vectors[i];
        if (!v || v.length !== config.embedDims) {
          throw new Error(
            `Embedding dimension mismatch for ${notionPath}: got ${v?.length ?? 0}, expected ${config.embedDims}`,
          );
        }
      }

      await insertChunkEmbeddings(
        chunkIds.map((chunkId, i) => ({ chunkId, embedding: vectors[i]! })),
      );

      indexedFiles++;
      indexedChunks += rowsForDb.length;

      if (config.indexProgressLog) {
        logger.info("notion.index.page", {
          project: project.id,
          breadcrumb: page.breadcrumb,
          chunks: rowsForDb.length,
        });
      }
    } catch (error) {
      logger.warn("notion.index.page_failed", {
        project: project.id,
        pageId: page.pageId,
        breadcrumb: page.breadcrumb,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const totalMs = Date.now() - indexStartedAt;
  logger.info("notion.index.complete", {
    project: project.id,
    indexedFiles,
    indexedChunks,
    skippedUnchanged,
    durationMs: totalMs,
    walkMs,
  });

  return { indexedFiles, indexedChunks };
}
