import { config } from "@/config";
import { getDb } from "@/db/client";

function assertEmbedDims(): number {
  const d = Math.floor(Number(config.embedDims));
  if (!Number.isFinite(d) || d < 1 || d > 16384) {
    throw new Error(`Invalid EMBED_DIMS in config: ${config.embedDims}`);
  }
  return d;
}

export async function initSchema(): Promise<void> {
  const sql = getDb();
  const dims = assertEmbedDims();

  await sql`CREATE EXTENSION IF NOT EXISTS vector`;

  await sql`
    CREATE TABLE IF NOT EXISTS projects (
      id               TEXT PRIMARY KEY,
      name             TEXT NOT NULL,
      source_path      TEXT NOT NULL,
      embed_provider   TEXT NOT NULL DEFAULT 'ollama',
      embed_model      TEXT NOT NULL DEFAULT 'nomic-embed-text',
      embed_dims       INTEGER NOT NULL DEFAULT 768,
      git_available    BOOLEAN DEFAULT FALSE,
      git_repo_root    TEXT,
      summary          TEXT,
      tech_stack       TEXT[],
      main_features    TEXT[],
      created_at       TIMESTAMPTZ DEFAULT NOW(),
      last_indexed_at  TIMESTAMPTZ
    )
  `;

  await sql`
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

  await sql`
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

  await sql`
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

  await sql`
    CREATE TABLE IF NOT EXISTS git_commit_files (
      id           SERIAL PRIMARY KEY,
      commit_id    INTEGER NOT NULL REFERENCES git_commits(id) ON DELETE CASCADE,
      file_path    TEXT NOT NULL,
      change_type  TEXT
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS git_diffs (
      id            SERIAL PRIMARY KEY,
      commit_id     INTEGER NOT NULL REFERENCES git_commits(id) ON DELETE CASCADE,
      file_path     TEXT NOT NULL,
      diff_content  TEXT NOT NULL
    )
  `;

  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS chunk_embeddings (
      chunk_id INTEGER PRIMARY KEY REFERENCES file_chunks(id) ON DELETE CASCADE,
      embedding vector(${dims})
    )
  `);

  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS git_embeddings (
      entry_id SERIAL PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL,
      ref_id INTEGER NOT NULL,
      embedding vector(${dims})
    )
  `);

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_git_embeddings_unique
    ON git_embeddings(project_id, entry_type, ref_id)
  `;

  await sql.unsafe(`
    CREATE INDEX IF NOT EXISTS idx_chunk_embeddings_vector
    ON chunk_embeddings
    USING ivfflat (embedding vector_cosine_ops)
    WITH (lists = 100)
  `);

  await sql.unsafe(`
    CREATE INDEX IF NOT EXISTS idx_git_embeddings_vector
    ON git_embeddings
    USING ivfflat (embedding vector_cosine_ops)
    WITH (lists = 100)
  `);

  await sql`CREATE INDEX IF NOT EXISTS idx_file_index_project ON file_index(project_id)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_file_index_project_path ON file_index(project_id, path)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_file_index_exports ON file_index USING GIN (exports)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_file_chunks_project ON file_chunks(project_id)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_file_chunks_file ON file_chunks(file_id)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_git_commits_project ON git_commits(project_id)`;
}
