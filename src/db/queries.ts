import path from "node:path";

import { config } from "@/config";
import { getDb } from "@/db/client";
import { embeddingColumnSqlType } from "@/db/embedding-pg-type";
import type { ProjectRecord } from "@/db/types";
import { normalizeNotionIndexedPath } from "@/indexer/notion/project";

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
  file_id: number;
  file_summary: string | null;
}

export interface FileIndexUpsertMeta {
  summary?: string | null;
  exports: string[];
  imports: string[];
  tags: string[];
}

export interface FileHashRow {
  path: string;
  hash: string | null;
  summary: string | null;
}

function vectorLiteral(vec: number[]): string {
  const parts = vec.map((n) => {
    if (!Number.isFinite(n))
      throw new Error("Embedding contains non-finite values");
    return String(n);
  });
  return `[${parts.join(",")}]`;
}

/** Cast for query parameters to match `chunk_embeddings.embedding` / `git_embeddings.embedding` column type. */
function embeddingSqlCast(): string {
  return `::${embeddingColumnSqlType(config.embedDims)}`;
}

function asStringArray(v: unknown): string[] | null {
  if (v == null) return null;
  if (Array.isArray(v)) return v.map((x) => String(x));
  return null;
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
    last_indexed_at:
      li == null ? null : li instanceof Date ? li.toISOString() : String(li),
    summary: row.summary == null ? null : String(row.summary),
    tech_stack: asStringArray(row.tech_stack),
    main_features: asStringArray(row.main_features),
  };
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const sql = getDb();
  const rows = await sql`SELECT * FROM projects ORDER BY created_at DESC`;
  return rows.map((r) => mapProjectRow(r as Record<string, unknown>));
}

export async function getProjectByIdOrName(
  nameOrId: string,
): Promise<ProjectRecord | null> {
  const sql = getDb();
  const rows = await sql`
    SELECT * FROM projects WHERE id = ${nameOrId} OR name = ${nameOrId} LIMIT 1
  `;
  const row = rows[0] as Record<string, unknown> | undefined;
  return row ? mapProjectRow(row) : null;
}

export async function insertProject(
  project: Omit<ProjectRecord, "created_at" | "last_indexed_at">,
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
  project: Omit<ProjectRecord, "created_at" | "last_indexed_at">,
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

export async function updateProjectIndexTimestamp(
  projectId: string,
): Promise<void> {
  const sql = getDb();
  await sql`UPDATE projects SET last_indexed_at = NOW() WHERE id = ${projectId}`;
}

export async function updateProjectGitMeta(
  projectId: string,
  gitAvailable: boolean,
  repoRoot: string | null,
): Promise<void> {
  const sql = getDb();
  await sql`
    UPDATE projects SET git_available = ${gitAvailable}, git_repo_root = ${repoRoot} WHERE id = ${projectId}
  `;
}

export async function updateProjectEmbedDims(
  projectId: string,
  embedDims: number,
): Promise<void> {
  const sql = getDb();
  await sql`UPDATE projects SET embed_dims = ${embedDims} WHERE id = ${projectId}`;
}

export async function updateProjectSummary(
  projectId: string,
  summary: string,
  techStack: string[],
  mainFeatures: string[],
): Promise<void> {
  const sql = getDb();
  await sql`
    UPDATE projects
    SET summary = ${summary},
        tech_stack = ${sql.array(techStack)},
        main_features = ${sql.array(mainFeatures)}
    WHERE id = ${projectId}
  `;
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

export async function listFilePathsForProject(
  projectId: string,
): Promise<string[]> {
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
  hash: string,
  meta: FileIndexUpsertMeta,
): Promise<number> {
  const sql = getDb();
  const summary = meta.summary ?? null;
  const exportsArr = meta.exports;
  const importsArr = meta.imports;
  const tagsArr = meta.tags;
  const rows = await sql`
    INSERT INTO file_index
      (project_id, path, language, size_bytes, hash, last_indexed_at, summary, exports, imports, tags)
    VALUES
      (${projectId}, ${relPath}, ${language}, ${sizeBytes}, ${hash}, NOW(),
       ${summary}, ${sql.array(exportsArr)}, ${sql.array(importsArr)}, ${sql.array(tagsArr)})
    ON CONFLICT (project_id, path)
    DO UPDATE SET
      language = EXCLUDED.language,
      size_bytes = EXCLUDED.size_bytes,
      hash = EXCLUDED.hash,
      last_indexed_at = NOW(),
      summary = COALESCE(EXCLUDED.summary, file_index.summary),
      exports = EXCLUDED.exports,
      imports = EXCLUDED.imports,
      tags = EXCLUDED.tags
    RETURNING id
  `;
  return Number((rows[0] as { id: number }).id);
}

export async function getFileHash(
  projectId: string,
  relPath: string,
): Promise<string | null> {
  const sql = getDb();
  const rows = await sql`
    SELECT hash FROM file_index WHERE project_id = ${projectId} AND path = ${relPath}
  `;
  const row = rows[0] as { hash: string } | undefined;
  return row?.hash ?? null;
}

export async function listFileHashesForProject(projectId: string): Promise<FileHashRow[]> {
  const sql = getDb();
  const rows = await sql`
    SELECT path, hash, summary FROM file_index WHERE project_id = ${projectId}
  `;
  return rows.map((row) => ({
    path: String(row.path),
    hash: row.hash == null ? null : String(row.hash),
    summary: row.summary == null ? null : String(row.summary)
  }));
}

export async function deleteFilesNotInProject(projectId: string, paths: string[]): Promise<void> {
  const sql = getDb();
  if (paths.length === 0) {
    await sql`DELETE FROM file_index WHERE project_id = ${projectId}`;
    return;
  }
  await sql`
    DELETE FROM file_index
    WHERE project_id = ${projectId}
      AND NOT (path = ANY(${sql.array(paths)}))
  `;
}

export async function deleteFileFromProject(projectId: string, relPath: string): Promise<void> {
  const sql = getDb();
  await sql`
    DELETE FROM file_index
    WHERE project_id = ${projectId}
      AND path = ${relPath}
  `;
}

export async function replaceFileChunks(
  projectId: string,
  fileId: number,
  chunks: FileChunkInsert[],
): Promise<number[]> {
  const sql = getDb();
  await sql`DELETE FROM file_chunks WHERE file_id = ${fileId} AND project_id = ${projectId}`;

  if (chunks.length === 0) return [];

  const rows = await sql`
    WITH inserted AS (
      INSERT INTO file_chunks
      ${sql(
        chunks.map((chunk) => ({
          project_id: projectId,
          file_id: fileId,
          chunk_index: chunk.chunk_index,
          chunk_type: chunk.chunk_type,
          name: chunk.name,
          content: chunk.content,
          line_start: chunk.line_start,
          line_end: chunk.line_end,
          token_count: chunk.token_count
        })),
        "project_id",
        "file_id",
        "chunk_index",
        "chunk_type",
        "name",
        "content",
        "line_start",
        "line_end",
        "token_count"
      )}
      RETURNING id, chunk_index
    )
    SELECT id FROM inserted ORDER BY chunk_index ASC
  `;
  return rows.map((row) => Number((row as { id: number }).id));
}

export async function insertChunkEmbedding(
  chunkId: number,
  embedding: number[],
): Promise<void> {
  const sql = getDb();
  const lit = vectorLiteral(embedding);
  const cast = embeddingSqlCast();
  await sql.unsafe(
    `INSERT INTO chunk_embeddings (chunk_id, embedding)
     VALUES ($1, $2${cast})
     ON CONFLICT (chunk_id) DO UPDATE SET embedding = EXCLUDED.embedding`,
    [chunkId, lit],
  );
}

export async function insertChunkEmbeddings(
  rows: Array<{ chunkId: number; embedding: number[] }>,
): Promise<void> {
  if (rows.length === 0) return;
  const sql = getDb();
  const cast = embeddingSqlCast();
  const valuesSql = rows
    .map((_, idx) => `($${idx * 2 + 1}, $${idx * 2 + 2}${cast})`)
    .join(", ");
  const params = rows.flatMap((row) => [row.chunkId, vectorLiteral(row.embedding)]);
  await sql.unsafe(
    `INSERT INTO chunk_embeddings (chunk_id, embedding)
     VALUES ${valuesSql}
     ON CONFLICT (chunk_id) DO UPDATE SET embedding = EXCLUDED.embedding`,
    params,
  );
}

export async function upsertGitEmbedding(
  projectId: string,
  entryType: string,
  refId: number,
  embedding: number[],
): Promise<void> {
  const sql = getDb();
  const lit = vectorLiteral(embedding);
  const cast = embeddingSqlCast();
  await sql.unsafe(
    `INSERT INTO git_embeddings (project_id, entry_type, ref_id, embedding)
     VALUES ($1, $2, $3, $4${cast})
     ON CONFLICT (project_id, entry_type, ref_id)
     DO UPDATE SET embedding = EXCLUDED.embedding`,
    [projectId, entryType, refId, lit],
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
  },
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

export async function listGitCommitHashes(projectId: string): Promise<string[]> {
  const sql = getDb();
  const rows = await sql`
    SELECT hash FROM git_commits WHERE project_id = ${projectId}
  `;
  return rows.map((row) => String(row.hash));
}

export async function upsertGitDiff(
  commitId: number,
  filePath: string,
  diffContent: string,
): Promise<void> {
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
  languageFilter?: string,
  pathExact?: string,
): Promise<ChunkSearchRow[]> {
  const sql = getDb();
  const lit = vectorLiteral(queryVector);
  const cast = embeddingSqlCast();

  if (languageFilter && pathExact) {
    const rows = await sql.unsafe(
      `SELECT c.content, c.name, c.chunk_type, c.line_start, c.line_end, f.path, f.language,
              f.id AS file_id, f.summary AS file_summary,
              ce.embedding <=> $1${cast} AS distance
       FROM chunk_embeddings ce
       INNER JOIN file_chunks c ON c.id = ce.chunk_id
       INNER JOIN file_index f ON f.id = c.file_id
       WHERE c.project_id = $2 AND f.language = $3 AND f.path = $4
       ORDER BY ce.embedding <=> $1${cast} ASC
       LIMIT $5`,
      [lit, projectId, languageFilter, pathExact, topK],
    );
    return rows as unknown as ChunkSearchRow[];
  }

  if (languageFilter) {
    const rows = await sql.unsafe(
      `SELECT c.content, c.name, c.chunk_type, c.line_start, c.line_end, f.path, f.language,
              f.id AS file_id, f.summary AS file_summary,
              ce.embedding <=> $1${cast} AS distance
       FROM chunk_embeddings ce
       INNER JOIN file_chunks c ON c.id = ce.chunk_id
       INNER JOIN file_index f ON f.id = c.file_id
       WHERE c.project_id = $2 AND f.language = $3
       ORDER BY ce.embedding <=> $1${cast} ASC
       LIMIT $4`,
      [lit, projectId, languageFilter, topK],
    );
    return rows as unknown as ChunkSearchRow[];
  }

  if (pathExact) {
    const rows = await sql.unsafe(
      `SELECT c.content, c.name, c.chunk_type, c.line_start, c.line_end, f.path, f.language,
              f.id AS file_id, f.summary AS file_summary,
              ce.embedding <=> $1${cast} AS distance
       FROM chunk_embeddings ce
       INNER JOIN file_chunks c ON c.id = ce.chunk_id
       INNER JOIN file_index f ON f.id = c.file_id
       WHERE c.project_id = $2 AND f.path = $3
       ORDER BY ce.embedding <=> $1${cast} ASC
       LIMIT $4`,
      [lit, projectId, pathExact, topK],
    );
    return rows as unknown as ChunkSearchRow[];
  }

  const rows = await sql.unsafe(
    `SELECT c.content, c.name, c.chunk_type, c.line_start, c.line_end, f.path, f.language,
            f.id AS file_id, f.summary AS file_summary,
            ce.embedding <=> $1${cast} AS distance
     FROM chunk_embeddings ce
     INNER JOIN file_chunks c ON c.id = ce.chunk_id
     INNER JOIN file_index f ON f.id = c.file_id
     WHERE c.project_id = $2
     ORDER BY ce.embedding <=> $1${cast} ASC
     LIMIT $3`,
    [lit, projectId, topK],
  );
  return rows as unknown as ChunkSearchRow[];
}

export async function searchGitEmbeddings(
  projectId: string,
  queryVector: number[],
  limit: number,
): Promise<unknown[]> {
  const sql = getDb();
  const lit = vectorLiteral(queryVector);
  const cast = embeddingSqlCast();
  const rows = await sql.unsafe(
    `SELECT entry_id, entry_type, ref_id, embedding <=> $1${cast} AS distance
     FROM git_embeddings
     WHERE project_id = $2
     ORDER BY embedding <=> $1${cast} ASC
     LIMIT $3`,
    [lit, projectId, limit],
  );
  return [...rows];
}

export type ResolveIndexedDocumentPathResult =
  | { status: "ok"; path: string }
  | { status: "missing" }
  | { status: "ambiguous"; paths: string[] };

export async function resolveIndexedDocumentPath(
  projectId: string,
  relPathInput: string,
): Promise<ResolveIndexedDocumentPathResult> {
  const norm = relPathInput.replaceAll("\\", "/").replace(/^\.\//, "");
  const sql = getDb();

  const exact = await sql`
    SELECT path FROM file_index
    WHERE project_id = ${projectId}
      AND path = ${norm}
      AND (
        LOWER(path) LIKE '%.pdf'
        OR LOWER(path) LIKE '%.docx'
        OR LOWER(path) LIKE '%.pptx'
      )
    LIMIT 2
  `;
  if (exact.length === 1) {
    return { status: "ok", path: String((exact[0] as { path: string }).path) };
  }

  const ci = await sql`
    SELECT path FROM file_index
    WHERE project_id = ${projectId}
      AND LOWER(path) = LOWER(${norm})
      AND (
        LOWER(path) LIKE '%.pdf'
        OR LOWER(path) LIKE '%.docx'
        OR LOWER(path) LIKE '%.pptx'
      )
    LIMIT 3
  `;
  if (ci.length === 1) {
    return { status: "ok", path: String((ci[0] as { path: string }).path) };
  }
  if (ci.length > 1) {
    return {
      status: "ambiguous",
      paths: ci.map((r) => String((r as { path: string }).path)),
    };
  }

  const base = path.basename(norm);
  const likeRows = await sql`
    SELECT path FROM file_index
    WHERE project_id = ${projectId}
      AND (
        LOWER(path) LIKE '%.pdf'
        OR LOWER(path) LIKE '%.docx'
        OR LOWER(path) LIKE '%.pptx'
      )
      AND (path = ${base} OR path LIKE ${"%/" + base})
    ORDER BY path
  `;
  if (likeRows.length === 1) {
    return { status: "ok", path: String((likeRows[0] as { path: string }).path) };
  }
  if (likeRows.length > 1) {
    return {
      status: "ambiguous",
      paths: likeRows.map((r) => String((r as { path: string }).path)),
    };
  }

  return { status: "missing" };
}

export interface IndexedDocumentChunkRow {
  chunk_index: number;
  name: string | null;
  chunk_type: string | null;
  content: string;
  line_start: number | null;
  line_end: number | null;
}

export async function listIndexedDocumentChunks(
  projectId: string,
  filePath: string,
  opts?: { chunkOrdinalStart?: number; chunkOrdinalEnd?: number },
): Promise<IndexedDocumentChunkRow[]> {
  const sql = getDb();
  const startOrd = opts?.chunkOrdinalStart ?? 1;
  const endOrd = opts?.chunkOrdinalEnd ?? startOrd + 149;
  const idxStart = Math.max(0, Math.floor(startOrd) - 1);
  const idxEnd = Math.max(idxStart, Math.floor(endOrd) - 1);

  const rows = await sql`
    SELECT fc.chunk_index, fc.name, fc.chunk_type, fc.content, fc.line_start, fc.line_end
    FROM file_chunks fc
    INNER JOIN file_index f ON f.id = fc.file_id
    WHERE fc.project_id = ${projectId}
      AND f.path = ${filePath}
      AND fc.chunk_index >= ${idxStart}
      AND fc.chunk_index <= ${idxEnd}
    ORDER BY fc.chunk_index ASC
  `;

  return rows.map((r) => {
    const row = r as Record<string, unknown>;
    return {
      chunk_index: Number(row.chunk_index),
      name: row.name == null ? null : String(row.name),
      chunk_type: row.chunk_type == null ? null : String(row.chunk_type),
      content: String(row.content),
      line_start: row.line_start == null ? null : Number(row.line_start),
      line_end: row.line_end == null ? null : Number(row.line_end),
    };
  });
}

export type ResolveIndexedNotionPathResult =
  | { status: "ok"; path: string }
  | { status: "ambiguous"; paths: string[] }
  | { status: "missing" };

/** Escape `%` and `_` for safe use inside ILIKE patterns (Postgres). */
function escapeForILikeFragment(fragment: string): string {
  return fragment.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

export async function resolveIndexedNotionPath(
  projectId: string,
  rawInput: string,
): Promise<ResolveIndexedNotionPathResult> {
  const sql = getDb();
  const input = rawInput.trim();

  const canonical = normalizeNotionIndexedPath(input);

  if (canonical.startsWith("notion::")) {
    const exact = await sql`
      SELECT path FROM file_index
      WHERE project_id = ${projectId} AND path = ${canonical}
      LIMIT 2
    `;
    if (exact.length === 1)
      return { status: "ok", path: String((exact[0] as { path: string }).path) };

    const hexLike = /^notion::[0-9a-f-]+$/i.test(canonical);
    if (exact.length === 0 && hexLike) {
      const loose = await sql`
        SELECT path FROM file_index
        WHERE project_id = ${projectId}
          AND path LIKE ${"notion::%"}
          AND REPLACE(REPLACE(LOWER(path), 'notion::', ''), '-', '') =
              REPLACE(REPLACE(${canonical}, 'notion::', ''), '-', '')
        LIMIT 2
      `;
      if (loose.length === 1)
        return { status: "ok", path: String((loose[0] as { path: string }).path) };
      if (loose.length > 1)
        return {
          status: "ambiguous",
          paths: loose.map((x) => String((x as { path: string }).path)),
        };
    }

    if (exact.length > 1) {
      return {
        status: "ambiguous",
        paths: exact.map((x) => String((x as { path: string }).path)),
      };
    }
  }

  const needle = escapeForILikeFragment(input);
  const likePattern = `%${needle}%`;
  const looseRows = await sql`
    SELECT path FROM file_index
    WHERE project_id = ${projectId}
      AND path LIKE ${"notion::%"}
      AND summary ILIKE ${likePattern} ESCAPE '\\'
    ORDER BY path
    LIMIT 5
  `;
  const paths = looseRows.map((r) => String((r as { path: string }).path));
  if (paths.length === 1) return { status: "ok", path: paths[0]! };
  if (paths.length > 1) return { status: "ambiguous", paths };

  return { status: "missing" };
}

export async function searchIndexedProjectRegex(
  projectId: string,
  regex: RegExp,
  opts: { maxResults: number; pathSubstring?: string },
): Promise<Array<{ path: string; matches: string[] }>> {
  const sql = getDb();
  const rows = await sql`
    SELECT f.path,
           string_agg(fc.content, ${"\n\n"} ORDER BY fc.chunk_index) AS body
    FROM file_index f
    INNER JOIN file_chunks fc ON fc.file_id = f.id AND fc.project_id = f.project_id
    WHERE f.project_id = ${projectId}
    GROUP BY f.path
    ORDER BY f.path
  `;

  const out: Array<{ path: string; matches: string[] }> = [];
  const globNeedle = opts.pathSubstring?.replaceAll("*", "") ?? "";

  for (const row of rows) {
    const r = row as { path: string; body: string };
    if (globNeedle && !r.path.includes(globNeedle)) continue;

    const lines = r.body.split("\n").filter((line) => regex.test(line)).slice(0, 3);
    if (lines.length === 0) continue;

    out.push({ path: r.path, matches: lines });
    if (out.length >= opts.maxResults) break;
  }

  return out;
}

/** Files whose `exports` array overlaps any of the given keywords (Postgres `&&`). */
export async function findFileIdsByExportOverlap(
  projectId: string,
  keywords: string[],
): Promise<number[]> {
  if (keywords.length === 0) return [];
  const sql = getDb();
  const rows = await sql`
    SELECT id FROM file_index
    WHERE project_id = ${projectId}
      AND exports IS NOT NULL
      AND exports && ${sql.array(keywords)}
  `;
  return rows.map((r) => Number((r as { id: number }).id));
}
