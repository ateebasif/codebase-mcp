import { getProjectByIdOrName, searchChunks, searchGitEmbeddings } from "@/db/registry";
import { getEmbedder } from "@/embedder/factory";
import { ProjectNotFoundError } from "@/utils/errors";

export interface RetrievalResult {
  path: string;
  language: string | null;
  name: string | null;
  chunk_type: string;
  line_start: number;
  line_end: number;
  content: string;
  distance: number;
}

export async function retrieve(
  projectNameOrId: string,
  query: string,
  options: { topK?: number; languageFilter?: string; includeGit?: boolean } = {}
): Promise<{ code: RetrievalResult[]; git: unknown[] }> {
  const project = await getProjectByIdOrName(projectNameOrId);
  if (!project) throw new ProjectNotFoundError(projectNameOrId);

  const embedder = getEmbedder(project.embed_provider);
  const [queryVector] = await embedder.embed([query]);

  const rows = await searchChunks(
    project.id,
    queryVector,
    options.topK ?? 8,
    options.languageFilter
  );

  const code: RetrievalResult[] = rows.map((r) => ({
    path: r.path,
    language: r.language,
    name: r.name,
    chunk_type: r.chunk_type,
    line_start: r.line_start,
    line_end: r.line_end,
    content: r.content,
    distance: Number(r.distance)
  }));

  let git: unknown[] = [];
  if (options.includeGit && project.git_available) {
    git = await searchGitEmbeddings(project.id, queryVector, 4);
  }

  return { code, git };
}
