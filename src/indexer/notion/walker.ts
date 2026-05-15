import type {
  DatabaseObjectResponse,
  PageObjectResponse,
} from "@notionhq/client/build/src/api-endpoints";

import { config } from "@/config";
import { getNotionClient } from "@/indexer/notion/client";
import { normalizeNotionId } from "@/indexer/notion/project";
import { extractPageTitle, sleep } from "@/indexer/notion/utils";
import { logger } from "@/utils/logger";

export interface NotionPageEntry {
  pageId: string;
  title: string;
  breadcrumb: string;
  lastEditedAt: string;
  type: "page" | "database";
  databaseId?: string;
  parentDatabaseId?: string;
}

type LinkTarget =
  | { kind: "page"; id: string }
  | { kind: "database"; id: string };

function parseLinkToPageTarget(block: {
  type?: string;
  link_to_page?: Record<string, unknown>;
}): LinkTarget | null {
  if (block.type !== "link_to_page") return null;
  const lt = block.link_to_page;
  if (!lt || typeof lt !== "object") return null;

  if (typeof lt.page_id === "string") return { kind: "page", id: lt.page_id };
  if (typeof lt.database_id === "string") return { kind: "database", id: lt.database_id };

  const ty = lt.type as string | undefined;
  if (ty === "page_id" && typeof lt.page_id === "string") return { kind: "page", id: lt.page_id };
  if (ty === "database_id" && typeof lt.database_id === "string") return { kind: "database", id: lt.database_id };

  return null;
}

/**
 * Blocks whose children we do **not** walk recursively. Nested list rows explode into thousands of
 * Notion API calls (same delay as layout recurse) and almost never contain `child_database` /
 * `link_to_page`; skipping them keeps discovery fast while still recursing headings, columns,
 * toggles, callouts, etc.
 */
const SKIP_RECURSIVE_CHILD_TREE_TYPES = new Set([
  "bulleted_list_item",
  "numbered_list_item",
  "to_do",
]);

function databaseDisplayTitle(db: DatabaseObjectResponse | Record<string, unknown>): string {
  const title = (db as DatabaseObjectResponse).title;
  if (!Array.isArray(title) || title.length === 0) return "Linked Database";
  const first = title[0] as { plain_text?: string } | undefined;
  const text = first?.plain_text?.trim();
  return text || "Linked Database";
}

export async function walkNotionPages(rootPageId: string): Promise<NotionPageEntry[]> {
  const results: NotionPageEntry[] = [];
  const notion = getNotionClient();

  const crawlCompletedPages = new Set<string>();
  const exploredDatabaseRoots = new Set<string>();
  const pushedPageIds = new Set<string>();
  const pushedDatabaseIds = new Set<string>();

  const debugRootBlockTypes = new Map<string, number>();
  const dataSourceIdsCache = new Map<string, string[]>();

  async function listAllDataSourceIds(databaseId: string): Promise<string[]> {
    const canon = normalizeNotionId(databaseId);
    const cached = dataSourceIdsCache.get(canon);
    if (cached) return cached;

    await sleep(config.notionFetchDelayMs);
    const database = await notion.databases.retrieve({ database_id: databaseId });
    if (!("data_sources" in database) || database.data_sources.length === 0) {
      dataSourceIdsCache.set(canon, []);
      return [];
    }
    const ids = database.data_sources.map((ds) => ds.id);
    dataSourceIdsCache.set(canon, ids);
    return ids;
  }

  async function crawlDatabase(databaseId: string, breadcrumbPath: string[]): Promise<void> {
    const canonDb = normalizeNotionId(databaseId);
    if (exploredDatabaseRoots.has(canonDb)) return;
    exploredDatabaseRoots.add(canonDb);

    const dataSourceIds = await listAllDataSourceIds(databaseId);
    if (dataSourceIds.length === 0) return;

    for (const dataSourceId of dataSourceIds) {
      await sleep(config.notionFetchDelayMs);
      let cursor: string | undefined;

      do {
        const response = await notion.dataSources.query({
          data_source_id: dataSourceId,
          start_cursor: cursor,
          page_size: 100,
          result_type: "page",
        });

        for (const item of response.results) {
          if (item.object !== "page" || !("properties" in item)) continue;
          const page = item as PageObjectResponse;
          const title = extractPageTitle(page.properties as Record<string, unknown>);
          const rowPath = [...breadcrumbPath, title];
          const pid = normalizeNotionId(page.id);

          if (!pushedPageIds.has(pid)) {
            pushedPageIds.add(pid);
            results.push({
              pageId: pid,
              title,
              breadcrumb: rowPath.join(" > "),
              lastEditedAt: page.last_edited_time,
              type: "page",
              parentDatabaseId: normalizeNotionId(databaseId),
            });
          }

          await crawl(page.id, rowPath);
        }

        cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
      } while (cursor);
    }
  }

  async function crawl(blockId: string, breadcrumbPath: string[]): Promise<void> {
    const canonBlock = normalizeNotionId(blockId);
    if (crawlCompletedPages.has(canonBlock)) return;
    crawlCompletedPages.add(canonBlock);

    await sleep(config.notionFetchDelayMs);

    let cursor: string | undefined;
    do {
      const response = await notion.blocks.children.list({
        block_id: blockId,
        start_cursor: cursor,
        page_size: 100,
      });

      if (config.notionDebugBlocks && normalizeNotionId(blockId) === normalizeNotionId(rootPageId)) {
        for (const block of response.results) {
          if (!("type" in block)) continue;
          const t = (block as { type: string }).type;
          debugRootBlockTypes.set(t, (debugRootBlockTypes.get(t) ?? 0) + 1);
        }
      }

      for (const block of response.results) {
        if (!("type" in block)) continue;
        const b = block as {
          type: string;
          id: string;
          child_page?: { title?: string };
          child_database?: { title?: string };
          link_to_page?: Record<string, unknown>;
        };
        const hasChildren =
          "has_children" in block && Boolean((block as { has_children?: boolean }).has_children);

        let traversedExplicitTarget = false;

        if (b.type === "child_page") {
          traversedExplicitTarget = true;
          const title = b.child_page?.title || "Untitled";
          const pageInfo = await notion.pages.retrieve({ page_id: b.id });
          const lastEdited =
            "last_edited_time" in pageInfo ? pageInfo.last_edited_time : new Date().toISOString();
          const pid = normalizeNotionId(b.id);

          if (!pushedPageIds.has(pid)) {
            pushedPageIds.add(pid);
            results.push({
              pageId: pid,
              title,
              breadcrumb: [...breadcrumbPath, title].join(" > "),
              lastEditedAt: lastEdited,
              type: "page",
            });
          }

          await crawl(b.id, [...breadcrumbPath, title]);
        } else if (b.type === "child_database") {
          traversedExplicitTarget = true;
          const title = b.child_database?.title || "Untitled Database";
          const dbPath = [...breadcrumbPath, title];
          const dbId = normalizeNotionId(b.id);

          if (!pushedDatabaseIds.has(dbId)) {
            pushedDatabaseIds.add(dbId);
            results.push({
              pageId: dbId,
              title,
              breadcrumb: dbPath.join(" > "),
              lastEditedAt: new Date().toISOString(),
              type: "database",
              databaseId: dbId,
            });
          }

          await crawlDatabase(b.id, dbPath);
        } else {
          const link = parseLinkToPageTarget(b);
          if (link?.kind === "database") {
            traversedExplicitTarget = true;
            await sleep(config.notionFetchDelayMs);
            const db = await notion.databases.retrieve({ database_id: link.id });
            const dbTitle = databaseDisplayTitle(db as DatabaseObjectResponse);
            const dbPath = [...breadcrumbPath, dbTitle];
            const dbId = normalizeNotionId(link.id);

            if (!pushedDatabaseIds.has(dbId)) {
              pushedDatabaseIds.add(dbId);
              results.push({
                pageId: dbId,
                title: dbTitle,
                breadcrumb: dbPath.join(" > "),
                lastEditedAt: new Date().toISOString(),
                type: "database",
                databaseId: dbId,
              });
            }

            await crawlDatabase(link.id, dbPath);
          } else if (link?.kind === "page") {
            traversedExplicitTarget = true;
            await sleep(config.notionFetchDelayMs);
            const pageInfo = await notion.pages.retrieve({ page_id: link.id });
            const title =
              "properties" in pageInfo
                ? extractPageTitle(pageInfo.properties as Record<string, unknown>)
                : "Untitled";
            const lastEdited =
              "last_edited_time" in pageInfo ? pageInfo.last_edited_time : new Date().toISOString();
            const pid = normalizeNotionId(link.id);

            if (!pushedPageIds.has(pid)) {
              pushedPageIds.add(pid);
              results.push({
                pageId: pid,
                title,
                breadcrumb: [...breadcrumbPath, title].join(" > "),
                lastEditedAt: lastEdited,
                type: "page",
              });
            }

            await crawl(link.id, [...breadcrumbPath, title]);
          }
        }

        /** Headings, columns, toggles, callouts, etc. nest databases and links; recurse without changing breadcrumb. */
        if (
          !traversedExplicitTarget &&
          hasChildren &&
          !SKIP_RECURSIVE_CHILD_TREE_TYPES.has(b.type)
        ) {
          await crawl(b.id, breadcrumbPath);
        }
      }

      cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
    } while (cursor);
  }

  const rootPage = await notion.pages.retrieve({ page_id: rootPageId });
  const rootTitle =
    "properties" in rootPage
      ? extractPageTitle(rootPage.properties as Record<string, unknown>)
      : "Notion Workspace";

  const rootNorm = normalizeNotionId(rootPageId);

  results.push({
    pageId: rootNorm,
    title: rootTitle,
    breadcrumb: rootTitle,
    lastEditedAt: "last_edited_time" in rootPage ? rootPage.last_edited_time : new Date().toISOString(),
    type: "page",
  });
  pushedPageIds.add(rootNorm);

  await crawl(rootPageId, [rootTitle]);

  if (config.notionDebugBlocks && debugRootBlockTypes.size > 0) {
    logger.info("notion.debug.root_block_types", {
      rootPageId: rootNorm,
      counts: Object.fromEntries(debugRootBlockTypes),
    });
  }

  return results;
}
