/** pgvector IVFFlat on `vector` supports at most this many indexed dimensions. */
export const PGVECTOR_VECTOR_IVFFLAT_MAX_DIMS = 2000;

/** pgvector IVFFlat on `halfvec` supports at most this many indexed dimensions (pgvector 0.7+). */
export const PGVECTOR_HALFVEC_IVFFLAT_MAX_DIMS = 4000;

export type PgEmbeddingColumnType = "vector" | "halfvec";

/**
 * SQL storage type for `chunk_embeddings.embedding` / `git_embeddings.embedding`.
 * - `dims <= 2000`: `vector` (ANN-friendly with IVFFlat).
 * - `2000 < dims <= 4000`: `halfvec` (IVFFlat cosine up to 4000 dims).
 * - `dims > 4000`: fall back to `vector` (no IVFFlat; sequential scan).
 */
export function embeddingColumnSqlType(dims: number): PgEmbeddingColumnType {
  if (dims <= PGVECTOR_VECTOR_IVFFLAT_MAX_DIMS) return "vector";
  if (dims <= PGVECTOR_HALFVEC_IVFFLAT_MAX_DIMS) return "halfvec";
  return "vector";
}

export function ivfflatCosineOpclass(columnType: PgEmbeddingColumnType): string {
  return columnType === "halfvec" ? "halfvec_cosine_ops" : "vector_cosine_ops";
}

/** Whether an IVFFlat cosine index can be created for this column type and dimension count. */
export function canCreateIvfflatIndex(columnType: PgEmbeddingColumnType, dims: number): boolean {
  if (columnType === "vector") return dims <= PGVECTOR_VECTOR_IVFFLAT_MAX_DIMS;
  return dims <= PGVECTOR_HALFVEC_IVFFLAT_MAX_DIMS;
}
