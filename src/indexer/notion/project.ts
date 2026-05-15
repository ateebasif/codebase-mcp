import type { ProjectRecord } from "@/db/types";

const NOTION_PREFIX = "notion::";

export function isNotionProject(project: ProjectRecord): boolean {
  return project.source_path.startsWith(NOTION_PREFIX);
}

export function extractNotionRootPageId(project: ProjectRecord): string {
  return project.source_path.slice(NOTION_PREFIX.length);
}

export function notionFilePath(pageId: string): string {
  return `${NOTION_PREFIX}${normalizeNotionId(pageId)}`;
}

/** Canonical hyphenated UUID fragment after notion:: prefix. */
export function normalizeNotionId(raw: string): string {
  const s = raw.trim().replace(/^notion::/i, "");
  const hex = s.replace(/-/g, "").toLowerCase();
  if (hex.length !== 32 || !/^[0-9a-f]+$/.test(hex)) return s;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Path stored on file_index for Notion pages (canonical notion::<uuid>). */
export function normalizeNotionIndexedPath(input: string): string {
  const t = input.trim();
  if (t.startsWith(NOTION_PREFIX))
    return `${NOTION_PREFIX}${normalizeNotionId(t.slice(NOTION_PREFIX.length))}`;
  const hexOnly = t.replace(/-/g, "").toLowerCase();
  if (hexOnly.length === 32 && /^[0-9a-f]+$/.test(hexOnly))
    return `${NOTION_PREFIX}${normalizeNotionId(hexOnly)}`;
  return t;
}
