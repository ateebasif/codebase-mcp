import { config } from "@/config";
import { getNotionClient } from "@/indexer/notion/client";
import { sleep } from "@/indexer/notion/utils";
import type { ParsedDocBlock } from "@/indexer/parsers/types";

type NotionBlock = {
  id: string;
  type: string;
  has_children?: boolean;
  [key: string]: unknown;
};

export async function parseNotionPage(pageId: string, breadcrumb: string): Promise<ParsedDocBlock[]> {
  const blocks = await fetchAllBlocks(pageId);
  return convertBlocksToDocBlocks(blocks, breadcrumb);
}

async function fetchAllBlocks(blockId: string): Promise<NotionBlock[]> {
  const notion = getNotionClient();
  const results: NotionBlock[] = [];
  let cursor: string | undefined;

  do {
    await sleep(config.notionFetchDelayMs);
    const response = await notion.blocks.children.list({
      block_id: blockId,
      start_cursor: cursor,
      page_size: 100,
    });
    results.push(...(response.results as NotionBlock[]));
    cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
  } while (cursor);

  return results;
}

function extractRichText(richText: unknown): string {
  if (!Array.isArray(richText)) return "";
  return richText.map((t) => (t as { plain_text?: string }).plain_text ?? "").join("");
}

function blockPayload(block: NotionBlock): Record<string, unknown> {
  const payload = block[block.type];
  return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
}

async function convertBlocksToDocBlocks(
  blocks: NotionBlock[],
  breadcrumb: string,
  depth = 0,
): Promise<ParsedDocBlock[]> {
  const docBlocks: ParsedDocBlock[] = [];
  let currentSection: string[] = [];
  let currentHeading: string | null = null;
  let blockIndex = 0;

  const flushSection = () => {
    const text = currentSection.join("\n").trim();
    if (!text) {
      currentSection = [];
      return;
    }
    docBlocks.push({
      content: text,
      name: currentHeading ?? breadcrumb,
      line_start: blockIndex,
      line_end: blockIndex,
    });
    currentSection = [];
  };

  for (const block of blocks) {
    blockIndex++;
    const type = block.type;
    const payload = blockPayload(block);

    if (["heading_1", "heading_2", "heading_3"].includes(type)) {
      flushSection();
      currentHeading = extractRichText(payload.rich_text);
      const level = type === "heading_1" ? 1 : type === "heading_2" ? 2 : 3;
      currentSection = [`${"#".repeat(level)} ${currentHeading}`];
      continue;
    }

    if (type === "paragraph") {
      const text = extractRichText(payload.rich_text);
      if (text.trim()) currentSection.push(text);
      continue;
    }

    if (type === "bulleted_list_item") {
      currentSection.push(`- ${extractRichText(payload.rich_text)}`);
      continue;
    }

    if (type === "numbered_list_item") {
      currentSection.push(`${blockIndex}. ${extractRichText(payload.rich_text)}`);
      continue;
    }

    if (type === "callout" || type === "quote") {
      const text = extractRichText(payload.rich_text);
      if (text.trim()) currentSection.push(`> ${text}`);
      continue;
    }

    if (type === "code") {
      const text = extractRichText(payload.rich_text);
      const lang = (payload.language as string | undefined) ?? "";
      if (text.trim()) currentSection.push(`\`\`\`${lang}\n${text}\n\`\`\``);
      continue;
    }

    if (type === "divider") {
      flushSection();
      continue;
    }

    if (type === "table" && block.has_children) {
      const rows = await fetchAllBlocks(block.id);
      const tableLines: string[] = [];
      for (const row of rows) {
        if (row.type !== "table_row") continue;
        const rowPayload = blockPayload(row);
        const cells = (rowPayload.cells ?? []) as unknown[][];
        tableLines.push("| " + cells.map((cell) => extractRichText(cell)).join(" | ") + " |");
      }
      if (tableLines.length > 0) {
        const sep =
          "| " +
          tableLines[0]!
            .split("|")
            .slice(1, -1)
            .map(() => "---")
            .join(" | ") +
          " |";
        tableLines.splice(1, 0, sep);
        currentSection.push(tableLines.join("\n"));
      }
      continue;
    }

    if (type === "toggle") {
      const toggleText = extractRichText(payload.rich_text);
      if (toggleText.trim()) currentSection.push(`**${toggleText}**`);
      if (block.has_children) {
        flushSection();
        const childBlocks = await fetchAllBlocks(block.id);
        docBlocks.push(...(await convertBlocksToDocBlocks(childBlocks, breadcrumb, depth + 1)));
      }
      continue;
    }

    if (type === "synced_block" && block.has_children) {
      const childBlocks = await fetchAllBlocks(block.id);
      docBlocks.push(...(await convertBlocksToDocBlocks(childBlocks, breadcrumb, depth + 1)));
      continue;
    }

    if (type === "column_list" && block.has_children) {
      const columns = await fetchAllBlocks(block.id);
      for (const col of columns) {
        if (col.type !== "column" || !col.has_children) continue;
        const colBlocks = await fetchAllBlocks(col.id);
        docBlocks.push(...(await convertBlocksToDocBlocks(colBlocks, breadcrumb, depth + 1)));
      }
      continue;
    }

    if (type === "child_page" || type === "child_database") continue;

    if (type === "image") {
      const caption = extractRichText(payload.caption);
      if (caption.trim()) currentSection.push(`[Image: ${caption}]`);
      continue;
    }

    if (type === "to_do") {
      const text = extractRichText(payload.rich_text);
      const checked = payload.checked ? "x" : " ";
      if (text.trim()) currentSection.push(`- [${checked}] ${text}`);
      continue;
    }
  }

  flushSection();
  return docBlocks;
}
