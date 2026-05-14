import { config } from "@/config";
import type { FileChunkInsert } from "@/db/queries";
import { buildChunkEmbedContent, type Chunk } from "@/indexer/chunker";
import { stripNullBytes, stripNullBytesNullable } from "@/utils/sanitize";
import { countTokens } from "@/utils/tokens";

export type EmbedHeaderParams = {
  projectName: string;
  projectSummary: string | null;
  relPath: string;
  fileSummary: string | null;
};

function buildEmbedText(h: EmbedHeaderParams, chunk: Chunk, displayName: string | null, body: string): string {
  return stripNullBytes(
    buildChunkEmbedContent({
      projectName: h.projectName,
      projectSummary: h.projectSummary,
      relPath: h.relPath,
      fileSummary: h.fileSummary,
      chunk_type: chunk.chunk_type,
      name: displayName,
      line_start: chunk.line_start,
      line_end: chunk.line_end,
      body: stripNullBytes(body),
    }),
  );
}

/** Token count using a worst-case part label so real labels (part 1/5) always stay under budget. */
function tokensWithPessimisticName(h: EmbedHeaderParams, chunk: Chunk, body: string): number {
  const worstName = chunk.name ? `${chunk.name} (part 99/99)` : "anonymous (part 99/99)";
  return countTokens(buildEmbedText(h, chunk, worstName, body));
}

/**
 * Binary-search the longest prefix of `text` whose full embed string stays within maxTokens.
 * Returns the entire string if it already fits.
 */
function longestFittingPrefix(
  h: EmbedHeaderParams,
  chunk: Chunk,
  text: string,
  maxTokens: number,
): string {
  if (tokensWithPessimisticName(h, chunk, text) <= maxTokens) return text;

  let lo = 0;
  let hi = text.length;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (tokensWithPessimisticName(h, chunk, text.slice(0, mid)) <= maxTokens) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return text.slice(0, Math.max(lo, 1));
}

/**
 * Split chunk body into consecutive segments such that each segment's full embed text
 * (header + body) fits within maxTokens. No text is dropped — every character of
 * chunk.content appears in exactly one segment.
 */
function splitBodyIntoSegments(
  h: EmbedHeaderParams,
  chunk: Chunk,
  maxTokens: number,
): string[] {
  const body = stripNullBytes(chunk.content);
  const segments: string[] = [];
  let remaining = body;

  while (remaining.length > 0) {
    const prefix = longestFittingPrefix(h, chunk, remaining, maxTokens);
    segments.push(prefix);
    remaining = remaining.slice(prefix.length);
  }

  return segments;
}

/**
 * Convert chunker output to DB-ready rows. When a chunk's embed text would exceed
 * `maxTokens`, its body is split into consecutive segments — each emitted as a
 * separate `FileChunkInsert` row with a `(part i/n)` suffix on the name.
 * Nothing is truncated; the whole content is always indexed.
 */
export function buildFileChunkInserts(
  h: EmbedHeaderParams,
  chunks: Chunk[],
  maxTokens = config.embedMaxInputTokens,
): FileChunkInsert[] {
  const rows: FileChunkInsert[] = [];
  let chunkIndex = 0;

  for (const chunk of chunks) {
    const segments = splitBodyIntoSegments(h, chunk, maxTokens);
    const total = segments.length;

    for (let i = 0; i < total; i++) {
      const displayName =
        total > 1
          ? stripNullBytesNullable(`${chunk.name ?? "anonymous"} (part ${i + 1}/${total})`)
          : stripNullBytesNullable(chunk.name);

      const content = buildEmbedText(h, chunk, displayName, segments[i]!);

      rows.push({
        chunk_index: chunkIndex++,
        chunk_type: chunk.chunk_type,
        name: displayName,
        content,
        line_start: chunk.line_start,
        line_end: chunk.line_end,
        token_count: countTokens(content),
      });
    }
  }

  return rows;
}
