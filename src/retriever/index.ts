import {
  findFileIdsByExportOverlap,
  getProjectByIdOrName,
  listFilePathsForProject,
  searchChunks,
  searchGitEmbeddings,
} from "@/db/registry";
import { getEmbedder } from "@/embedder/factory";
import { ProjectNotFoundError } from "@/utils/errors";

import { fileTypeRerankAdjustment, isRerankCodeSourcePath, shouldPreferCodeRows } from "./file-type-rerank";
import { resolveFileReference } from "./resolve-file-reference";
import {
  buildScopedInFileQuery,
  lexicalScopedFileAdjustment,
} from "./scoped-file-query";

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

function rowSortScore(query: string, row: { distance: number; path: string; file_id: number }, boosted: Set<number>): number {
  let d = Number(row.distance) + fileTypeRerankAdjustment(query, row.path);
  if (boosted.has(row.file_id)) d -= 0.08;
  return d;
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

  const topK = options.topK ?? 8;
  const embedder = getEmbedder(project.embed_provider);

  const indexedPaths = await listFilePathsForProject(project.id);
  const ref = resolveFileReference(query, indexedPaths);
  const pathScope = ref.status === "resolved" ? ref.path : undefined;
  const effectiveQuery = pathScope ? buildScopedInFileQuery(query, pathScope) : query;

  const [queryVector] = await embedder.embed([effectiveQuery]);

  let gitQueryVector = queryVector;
  if (pathScope && options.includeGit && project.git_available) {
    const [gv] = await embedder.embed([query]);
    gitQueryVector = gv;
  }

  const keywords = extractQueryKeywords(effectiveQuery);
  const exportMatches = await findFileIdsByExportOverlap(project.id, keywords);
  const boosted = new Set(exportMatches);

  const candidateLimit = pathScope
    ? Math.min(Math.max(topK * 10, 64), 160)
    : Math.min(Math.max(topK * 6, 32), 96);
  let rows = await searchChunks(
    project.id,
    queryVector,
    candidateLimit,
    options.languageFilter,
    pathScope,
  );

  if (rows.length > 0) {
    rows = [...rows].sort((a, b) => {
      const da =
        rowSortScore(effectiveQuery, a, boosted) +
        (pathScope ? lexicalScopedFileAdjustment(effectiveQuery, a) : 0);
      const db =
        rowSortScore(effectiveQuery, b, boosted) +
        (pathScope ? lexicalScopedFileAdjustment(effectiveQuery, b) : 0);
      return da - db;
    });
  }

  if (shouldPreferCodeRows(effectiveQuery) && !pathScope && rows.length > 0) {
    const onlyCode = rows.filter((r) => isRerankCodeSourcePath(r.path));
    if (onlyCode.length >= 1) {
      rows = onlyCode;
    }
  }

  rows = rows.slice(0, topK);

  const context_prefix = project.summary?.trim()
    ? `Project: ${project.name} — ${project.summary.trim()}\n\n`
    : `Project: ${project.name}\n\n`;

  const code: RetrievalResult[] = rows.map((r) => {
    const sum = r.file_summary?.trim() ?? null;
    const path_display = sum ? `=== ${r.path} — ${sum} ===` : `=== ${r.path} ===`;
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
    git = await searchGitEmbeddings(project.id, gitQueryVector, 4);
  }

  return { context_prefix, code, git };
}
