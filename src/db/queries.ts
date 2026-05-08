import { getDb } from "@/db/client";
import type { ProjectRecord } from "@/db/types";

export interface FileChunkInsert {
  chunk_index: number;
  chunk_type: string;
  name: string | null;
  content: string;
  line_start: number;
  line_end: number;
  token_count: number;
}

export interface ChunkSearchRow {
  content: string;
  name: string | null;
  chunk_type: string;
  line_start: number;
  line_end: number;
  path: string;
  language: string | null;
  distance: number;
}

function vectorLiteral(vec: number[]): string {
  const parts = vec.map((n) => {
    if (!Number.isFinite(n)) throw new Error("Embedding contains non-finite values");
    return String(n);
  });
  return `[${parts.join(",")}]`;
}

function mapProjectRow(row: Record<string, unknown>): ProjectRecord {
  const ca = row.created_at;
  const li = row.last_indexed_at;
  return {
    id: row.id as string,
    name: row.name as string,
    source_path: row.source_path as string,
    embed_provider: row.embed_provider as string,
    embed_model: row.embed_model as string,
    embed_dims: Number(row.embed_dims),
    git_available: Boolean(row.git_available),
    git_repo_root: (row.git_repo_root as string | null) ?? null,
    created_at: ca instanceof Date ? ca.toISOString() : String(ca),
    last_indexed_at: li == null ? null : li instanceof Date ? li.toISOString() : String(li)
  };
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const sql = getDb();
  const rows = await sql`SELECT * FROM projects ORDER BY created_at DESC`;
  return rows.map((r) => mapProjectRow(r as Record<string, unknown>));
}

export async function getProjectByIdOrName(nameOrId: string): Promise<ProjectRecord | null> {
  const sql = getDb();
  const rows = await sql`
    SELECT * FROM projects WHERE id = ${nameOrId} OR name = ${nameOrId} LIMIT 1
  `;
  const row = rows[0] as Record<string, unknown> | undefined;
  return row ? mapProjectRow(row) : null;
}

export async function insertProject(
  project: Omit<ProjectRecord, "created_at" | "last_indexed_at">
): Promise<void> {
  const sql = getDb();
  await sql`
    INSERT INTO projects
      (id, name, source_path, embed_provider, embed_model, embed_dims, git_available, git_repo_root)
    VALUES
      (${project.id}, ${project.name}, ${project.source_path}, ${project.embed_provider},
       ${project.embed_model}, ${project.embed_dims}, ${project.git_available}, ${project.git_repo_root})
  `;
}

/** Same row identity (`id` slug): update paths/settings so re-register after a failed index works. */
export async function upsertProject(
  project: Omit<ProjectRecord, "created_at" | "last_indexed_at">
): Promise<void> {
  const sql = getDb();
  await sql`
    INSERT INTO projects
      (id, name, source_path, embed_provider, embed_model, embed_dims, git_available, git_repo_root)
    VALUES
      (${project.id}, ${project.name}, ${project.source_path}, ${project.embed_provider},
       ${project.embed_model}, ${project.embed_dims}, ${project.git_available}, ${project.git_repo_root})
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      source_path = EXCLUDED.source_path,
      embed_provider = EXCLUDED.embed_provider,
      embed_model = EXCLUDED.embed_model,
      embed_dims = EXCLUDED.embed_dims,
      git_available = EXCLUDED.git_available,
      git_repo_root = EXCLUDED.git_repo_root
  `;
}

export async function updateProjectIndexTimestamp(projectId: string): Promise<void> {
  const sql = getDb();
  await sql`UPDATE projects SET last_indexed_at = NOW() WHERE id = ${projectId}`;
}

export async function updateProjectGitMeta(
  projectId: string,
  gitAvailable: boolean,
  repoRoot: string | null
): Promise<void> {
  const sql = getDb();
  await sql`
    UPDATE projects SET git_available = ${gitAvailable}, git_repo_root = ${repoRoot} WHERE id = ${projectId}
  `;
}

export async function updateProjectEmbedDims(projectId: string, embedDims: number): Promise<void> {
  const sql = getDb();
  await sql`UPDATE projects SET embed_dims = ${embedDims} WHERE id = ${projectId}`;
}

export async function removeProject(projectId: string): Promise<void> {
  const sql = getDb();
  await sql`DELETE FROM projects WHERE id = ${projectId}`;
}

export async function wipeProjectIndex(projectId: string): Promise<void> {
  const sql = getDb();
  await sql`DELETE FROM git_embeddings WHERE project_id = ${projectId}`;
  await sql`DELETE FROM file_index WHERE project_id = ${projectId}`;
  await sql`DELETE FROM git_commits WHERE project_id = ${projectId}`;
}

export async function listFilePathsForProject(projectId: string): Promise<string[]> {
  const sql = getDb();
  const rows = await sql`
    SELECT path FROM file_index WHERE project_id = ${projectId} ORDER BY path ASC
  `;
  return rows.map((r) => r.path as string);
}

export async function upsertFileIndex(
  projectId: string,
  relPath: string,
  language: string,
  sizeBytes: number,
  hash: string
): Promise<number> {
  const sql = getDb();
  const rows = await sql`
    INSERT INTO file_index (project_id, path, language, size_bytes, hash, last_indexed_at)
    VALUES (${projectId}, ${relPath}, ${language}, ${sizeBytes}, ${hash}, NOW())
    ON CONFLICT (project_id, path)
    DO UPDATE SET
      language = EXCLUDED.language,
      size_bytes = EXCLUDED.size_bytes,
      hash = EXCLUDED.hash,
      last_indexed_at = NOW()
    RETURNING id
  `;
  return Number((rows[0] as { id: number }).id);
}

export async function getFileHash(projectId: string, relPath: string): Promise<string | null> {
  const sql = getDb();
  const rows = await sql`
    SELECT hash FROM file_index WHERE project_id = ${projectId} AND path = ${relPath}
  `;
  const row = rows[0] as { hash: string } | undefined;
  return row?.hash ?? null;
}

export async function replaceFileChunks(
  projectId: string,
  fileId: number,
  chunks: FileChunkInsert[]
): Promise<number[]> {
  const sql = getDb();
  await sql`DELETE FROM file_chunks WHERE file_id = ${fileId} AND project_id = ${projectId}`;

  const chunkIds: number[] = [];
  for (const chunk of chunks) {
    const rows = await sql`
      INSERT INTO file_chunks
        (project_id, file_id, chunk_index, chunk_type, name, content, line_start, line_end, token_count)
      VALUES
        (${projectId}, ${fileId}, ${chunk.chunk_index}, ${chunk.chunk_type}, ${chunk.name},
         ${chunk.content}, ${chunk.line_start}, ${chunk.line_end}, ${chunk.token_count})
      RETURNING id
    `;
    chunkIds.push(Number((rows[0] as { id: number }).id));
  }
  return chunkIds;
}

export async function insertChunkEmbedding(chunkId: number, embedding: number[]): Promise<void> {
  const sql = getDb();
  const lit = vectorLiteral(embedding);
  await sql.unsafe(
    `INSERT INTO chunk_embeddings (chunk_id, embedding)
     VALUES ($1, $2::vector)
     ON CONFLICT (chunk_id) DO UPDATE SET embedding = EXCLUDED.embedding`,
    [chunkId, lit]
  );
}

export async function upsertGitEmbedding(
  projectId: string,
  entryType: string,
  refId: number,
  embedding: number[]
): Promise<void> {
  const sql = getDb();
  const lit = vectorLiteral(embedding);
  await sql.unsafe(
    `INSERT INTO git_embeddings (project_id, entry_type, ref_id, embedding)
     VALUES ($1, $2, $3, $4::vector)
     ON CONFLICT (project_id, entry_type, ref_id)
     DO UPDATE SET embedding = EXCLUDED.embedding`,
    [projectId, entryType, refId, lit]
  );
}

export async function insertGitCommit(
  projectId: string,
  row: {
    hash: string;
    short_hash: string;
    author: string;
    committed_at: string;
    message: string;
    body: string;
  }
): Promise<number> {
  const sql = getDb();
  const rows = await sql`
    INSERT INTO git_commits (project_id, hash, short_hash, author, committed_at, message, body)
    VALUES
      (${projectId}, ${row.hash}, ${row.short_hash}, ${row.author}, ${row.committed_at}::timestamptz,
       ${row.message}, ${row.body})
    ON CONFLICT (project_id, hash) DO NOTHING
    RETURNING id
  `;
  if (rows.length > 0) return Number((rows[0] as { id: number }).id);
  const found = await sql`
    SELECT id FROM git_commits WHERE project_id = ${projectId} AND hash = ${row.hash} LIMIT 1
  `;
  return Number((found[0] as { id: number }).id);
}

export async function upsertGitDiff(commitId: number, filePath: string, diffContent: string): Promise<void> {
  const sql = getDb();
  await sql`DELETE FROM git_diffs WHERE commit_id = ${commitId} AND file_path = ${filePath}`;
  await sql`
    INSERT INTO git_diffs (commit_id, file_path, diff_content)
    VALUES (${commitId}, ${filePath}, ${diffContent})
  `;
}

export async function searchChunks(
  projectId: string,
  queryVector: number[],
  topK: number,
  languageFilter?: string
): Promise<ChunkSearchRow[]> {
  const sql = getDb();
  const lit = vectorLiteral(queryVector);
  if (languageFilter) {
    const rows = await sql.unsafe(
      `SELECT c.content, c.name, c.chunk_type, c.line_start, c.line_end, f.path, f.language,
              ce.embedding <=> $1::vector AS distance
       FROM chunk_embeddings ce
       INNER JOIN file_chunks c ON c.id = ce.chunk_id
       INNER JOIN file_index f ON f.id = c.file_id
       WHERE c.project_id = $2 AND f.language = $3
       ORDER BY ce.embedding <=> $1::vector ASC
       LIMIT $4`,
      [lit, projectId, languageFilter, topK]
    );
    return rows as unknown as ChunkSearchRow[];
  }
  const rows = await sql.unsafe(
    `SELECT c.content, c.name, c.chunk_type, c.line_start, c.line_end, f.path, f.language,
            ce.embedding <=> $1::vector AS distance
     FROM chunk_embeddings ce
     INNER JOIN file_chunks c ON c.id = ce.chunk_id
     INNER JOIN file_index f ON f.id = c.file_id
     WHERE c.project_id = $2
     ORDER BY ce.embedding <=> $1::vector ASC
     LIMIT $3`,
    [lit, projectId, topK]
  );
  return rows as unknown as ChunkSearchRow[];
}

export async function searchGitEmbeddings(
  projectId: string,
  queryVector: number[],
  limit: number
): Promise<unknown[]> {
  const sql = getDb();
  const lit = vectorLiteral(queryVector);
  const rows = await sql.unsafe(
    `SELECT entry_id, entry_type, ref_id, embedding <=> $1::vector AS distance
     FROM git_embeddings
     WHERE project_id = $2
     ORDER BY embedding <=> $1::vector ASC
     LIMIT $3`,
    [lit, projectId, limit]
  );
  return [...rows];
}
