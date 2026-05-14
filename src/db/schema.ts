import { config } from "@/config";
import { getDb } from "@/db/client";
import {
  canCreateIvfflatIndex,
  embeddingColumnSqlType,
  ivfflatCosineOpclass,
} from "@/db/embedding-pg-type";
import { logger } from "@/utils/logger";

function assertEmbedDims(): number {
  const d = Math.floor(Number(config.embedDims));
  if (!Number.isFinite(d) || d < 1 || d > 16384) {
    throw new Error(`Invalid EMBED_DIMS in config: ${config.embedDims}`);
  }
  return d;
}

export async function initSchema(): Promise<void> {
  const sql = getDb();
  await sql.begin(async (tx) => {
    await tx.unsafe("SET LOCAL client_min_messages TO WARNING");
    const dims = assertEmbedDims();
    const colType = embeddingColumnSqlType(dims);
    const typeSql = colType === "halfvec" ? `halfvec(${dims})` : `vector(${dims})`;

    await tx`CREATE EXTENSION IF NOT EXISTS vector`;

    await tx`
    CREATE TABLE IF NOT EXISTS projects (
      id               TEXT PRIMARY KEY,
      name             TEXT NOT NULL,
      source_path      TEXT NOT NULL,
      embed_provider   TEXT NOT NULL DEFAULT 'ollama',
      embed_model      TEXT NOT NULL DEFAULT 'qwen3-embedding:4b',
      embed_dims       INTEGER NOT NULL DEFAULT 2560,
      git_available    BOOLEAN DEFAULT FALSE,
      git_repo_root    TEXT,
      summary          TEXT,
      tech_stack       TEXT[],
      main_features    TEXT[],
      created_at       TIMESTAMPTZ DEFAULT NOW(),
      last_indexed_at  TIMESTAMPTZ
    )
  `;

    await tx`
    CREATE TABLE IF NOT EXISTS file_index (
      id               SERIAL PRIMARY KEY,
      project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      path             TEXT NOT NULL,
      language         TEXT,
      size_bytes       INTEGER,
      hash             TEXT,
      summary          TEXT,
      exports          TEXT[],
      imports          TEXT[],
      tags             TEXT[],
      last_indexed_at  TIMESTAMPTZ,
      UNIQUE(project_id, path)
    )
  `;

    await tx`
    CREATE TABLE IF NOT EXISTS file_chunks (
      id           SERIAL PRIMARY KEY,
      project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      file_id      INTEGER NOT NULL REFERENCES file_index(id) ON DELETE CASCADE,
      chunk_index  INTEGER,
      chunk_type   TEXT,
      name         TEXT,
      content      TEXT NOT NULL,
      line_start   INTEGER,
      line_end     INTEGER,
      token_count  INTEGER
    )
  `;

    await tx`
    CREATE TABLE IF NOT EXISTS git_commits (
      id            SERIAL PRIMARY KEY,
      project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      hash          TEXT NOT NULL,
      short_hash    TEXT NOT NULL,
      author        TEXT,
      committed_at  TIMESTAMPTZ,
      message       TEXT NOT NULL,
      body          TEXT,
      UNIQUE(project_id, hash)
    )
  `;

    await tx`
    CREATE TABLE IF NOT EXISTS git_commit_files (
      id           SERIAL PRIMARY KEY,
      commit_id    INTEGER NOT NULL REFERENCES git_commits(id) ON DELETE CASCADE,
      file_path    TEXT NOT NULL,
      change_type  TEXT
    )
  `;

    await tx`
    CREATE TABLE IF NOT EXISTS git_diffs (
      id            SERIAL PRIMARY KEY,
      commit_id     INTEGER NOT NULL REFERENCES git_commits(id) ON DELETE CASCADE,
      file_path     TEXT NOT NULL,
      diff_content  TEXT NOT NULL
    )
  `;

    await tx.unsafe(`
    CREATE TABLE IF NOT EXISTS chunk_embeddings (
      chunk_id INTEGER PRIMARY KEY REFERENCES file_chunks(id) ON DELETE CASCADE,
      embedding ${typeSql}
    )
  `);

    await tx.unsafe(`
    CREATE TABLE IF NOT EXISTS git_embeddings (
      entry_id SERIAL PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL,
      ref_id INTEGER NOT NULL,
      embedding ${typeSql}
    )
  `);

    await tx`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_git_embeddings_unique
    ON git_embeddings(project_id, entry_type, ref_id)
  `;

    if (canCreateIvfflatIndex(colType, dims)) {
      const opc = ivfflatCosineOpclass(colType);
      await tx.unsafe(`
      CREATE INDEX IF NOT EXISTS idx_chunk_embeddings_vector
      ON chunk_embeddings
      USING ivfflat (embedding ${opc})
      WITH (lists = 100)
    `);
      await tx.unsafe(`
      CREATE INDEX IF NOT EXISTS idx_git_embeddings_vector
      ON git_embeddings
      USING ivfflat (embedding ${opc})
      WITH (lists = 100)
    `);
    } else {
      logger.warn(
        "pgvector IVFFlat cosine index skipped — similarity search will use sequential scans until you lower EMBED_DIMS or wipe and recreate with a supported width",
        { embedDims: dims, columnType: colType },
      );
    }

    await tx`CREATE INDEX IF NOT EXISTS idx_file_index_project ON file_index(project_id)`;
    await tx`CREATE INDEX IF NOT EXISTS idx_file_index_project_path ON file_index(project_id, path)`;
    await tx`CREATE INDEX IF NOT EXISTS idx_file_index_exports ON file_index USING GIN (exports)`;
    await tx`CREATE INDEX IF NOT EXISTS idx_file_chunks_project ON file_chunks(project_id)`;
    await tx`CREATE INDEX IF NOT EXISTS idx_file_chunks_file ON file_chunks(file_id)`;
    await tx`CREATE INDEX IF NOT EXISTS idx_git_commits_project ON git_commits(project_id)`;
  });
}
