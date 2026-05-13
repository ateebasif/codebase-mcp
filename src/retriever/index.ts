import {
  findFileIdsByExportOverlap,
  getProjectByIdOrName,
  searchChunks,
  searchGitEmbeddings,
} from "@/db/registry";
import { getEmbedder } from "@/embedder/factory";
import { ProjectNotFoundError } from "@/utils/errors";

export interface RetrievalResult {
  path: string;
  path_display: string;
  file_summary: string | null;
  language: string | null;
  name: string | null;
  chunk_type: string;
  line_start: number;
  line_end: number;
  content: string;
  distance: number;
}

function extractQueryKeywords(query: string): string[] {
  const matches = query.match(/\b[A-Za-z_][A-Za-z0-9_]{2,}\b/g) ?? [];
  return [...new Set(matches)];
}

export async function retrieve(
  projectNameOrId: string,
  query: string,
  options: {
    topK?: number;
    languageFilter?: string;
    includeGit?: boolean;
  } = {},
): Promise<{
  context_prefix: string;
  code: RetrievalResult[];
  git: unknown[];
}> {
  const project = await getProjectByIdOrName(projectNameOrId);
  if (!project) throw new ProjectNotFoundError(projectNameOrId);

  const embedder = getEmbedder(project.embed_provider);
  const [queryVector] = await embedder.embed([query]);

  const topK = options.topK ?? 8;
  const keywords = extractQueryKeywords(query);
  const exportMatches = await findFileIdsByExportOverlap(project.id, keywords);
  const boosted = new Set(exportMatches);

  const candidateLimit = Math.min(Math.max(topK * 4, 16), 64);
  let rows = await searchChunks(
    project.id,
    queryVector,
    candidateLimit,
    options.languageFilter,
  );

  if (boosted.size > 0 && rows.length > 0) {
    rows = [...rows].sort((a, b) => {
      const da = Number(a.distance) - (boosted.has(a.file_id) ? 0.08 : 0);
      const db = Number(b.distance) - (boosted.has(b.file_id) ? 0.08 : 0);
      return da - db;
    });
  }
  rows = rows.slice(0, topK);

  const context_prefix = project.summary?.trim()
    ? `Project: ${project.name} — ${project.summary.trim()}\n\n`
    : `Project: ${project.name}\n\n`;

  const code: RetrievalResult[] = rows.map((r) => {
    const sum = r.file_summary?.trim() ?? null;
    const path_display = sum
      ? `=== ${r.path} — ${sum} ===`
      : `=== ${r.path} ===`;
    return {
      path: r.path,
      path_display,
      file_summary: sum,
      language: r.language,
      name: r.name,
      chunk_type: r.chunk_type,
      line_start: r.line_start,
      line_end: r.line_end,
      content: r.content,
      distance: Number(r.distance),
    };
  });

  let git: unknown[] = [];
  if (options.includeGit && project.git_available) {
    git = await searchGitEmbeddings(project.id, queryVector, 4);
  }

  return { context_prefix, code, git };
}
