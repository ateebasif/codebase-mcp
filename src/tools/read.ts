import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import {
  getProjectByIdOrName,
  listIndexedDocumentChunks,
  resolveIndexedDocumentPath,
  resolveIndexedNotionPath,
} from "@/db/registry";
import { isDocumentFilePath } from "@/indexer/doc-paths";
import { isNotionProject } from "@/indexer/notion/project";
import type { ProjectSession } from "@/state/session";

const DOC_CHUNK_WINDOW_DEFAULT = 150;
const DOC_CHUNK_WINDOW_MAX = 500;

function clampDocChunkRange(
  lineStart: number | undefined,
  lineEnd: number | undefined,
): { start: number; end: number } {
  const start = lineStart != null ? Math.max(1, Math.floor(lineStart)) : 1;
  let end = lineEnd != null ? Math.max(start, Math.floor(lineEnd)) : start + DOC_CHUNK_WINDOW_DEFAULT - 1;
  if (end - start + 1 > DOC_CHUNK_WINDOW_MAX) {
    end = start + DOC_CHUNK_WINDOW_MAX - 1;
  }
  return { start, end };
}

export function registerReadTool(server: any, session: ProjectSession) {
  server.tool(
    "read_file",
    {
      path: z.string().min(1),
      project: z.string().optional(),
      line_start: z.number().int().optional(),
      line_end: z.number().int().optional(),
    },
    async ({
      path: relPath,
      project,
      line_start,
      line_end,
    }: {
      path: string;
      project?: string;
      line_start?: number;
      line_end?: number;
    }) => {
      const target = session.resolveProject(project);
      const record = await getProjectByIdOrName(target);
      if (!record) throw new Error(`Project not found: ${target}`);

      if (isDocumentFilePath(relPath)) {
        const resolved = await resolveIndexedDocumentPath(record.id, relPath);
        if (resolved.status === "ambiguous") {
          return {
            content: [
              {
                type: "text",
                text: `Ambiguous document path. Matches:\n${resolved.paths.join("\n")}\nUse the full project-relative path.`,
              },
            ],
          };
        }
        if (resolved.status === "missing") {
          return {
            content: [
              {
                type: "text",
                text: `Document not found in index: ${relPath}. Register the project and run indexing so PDF/DOCX/PPTX are available.`,
              },
            ],
          };
        }

        const { start, end } = clampDocChunkRange(line_start, line_end);
        const chunks = await listIndexedDocumentChunks(record.id, resolved.path, {
          chunkOrdinalStart: start,
          chunkOrdinalEnd: end,
        });
        if (chunks.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: `No indexed chunks for document ${resolved.path} in range [${start}, ${end}] (1-based chunk ordinals).`,
              },
            ],
          };
        }

        const parts = chunks.map((c) => {
          const label = c.name?.trim() ? c.name : `chunk_index=${c.chunk_index}`;
          return `--- ${label} (ordinal ${c.chunk_index + 1}) ---\n${c.content}`;
        });
        return { content: [{ type: "text", text: parts.join("\n\n") }] };
      }

      if (isNotionProject(record)) {
        const resolved = await resolveIndexedNotionPath(record.id, relPath);
        if (resolved.status === "ambiguous") {
          return {
            content: [
              {
                type: "text",
                text: `Ambiguous Notion path. Matches:\n${resolved.paths.join("\n")}\nPass notion::<page_uuid> or a unique breadcrumb substring.`,
              },
            ],
          };
        }
        if (resolved.status === "missing") {
          return {
            content: [
              {
                type: "text",
                text: `Notion page not found in index for path "${relPath}". Use ask_codebase to locate notion::<pageId>, then reindex if needed.`,
              },
            ],
          };
        }

        const { start, end } = clampDocChunkRange(line_start, line_end);
        const chunks = await listIndexedDocumentChunks(record.id, resolved.path, {
          chunkOrdinalStart: start,
          chunkOrdinalEnd: end,
        });
        if (chunks.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: `No indexed chunks for Notion page ${resolved.path} in range [${start}, ${end}] (1-based chunk ordinals).`,
              },
            ],
          };
        }

        const parts = chunks.map((c) => {
          const label = c.name?.trim() ? c.name : `chunk_index=${c.chunk_index}`;
          return `--- ${label} (ordinal ${c.chunk_index + 1}) ---\n${c.content}`;
        });
        return { content: [{ type: "text", text: parts.join("\n\n") }] };
      }

      const absPath = path.join(record.source_path, relPath);
      const content = fs.readFileSync(absPath, "utf8");
      if (!line_start && !line_end) return { content: [{ type: "text", text: content }] };

      const lines = content.split("\n");
      const start = Math.max(1, line_start ?? 1);
      const end = Math.min(lines.length, line_end ?? lines.length);
      const range = lines.slice(start - 1, end).join("\n");
      return { content: [{ type: "text", text: range }] };
    },
  );
}
