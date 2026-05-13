export interface FileRecord {
  id: number;
  project_id: string;
  path: string;
  language: string | null;
  size_bytes: number | null;
  hash: string | null;
  last_indexed_at: string | null;
  summary?: string | null;
  exports?: string[] | null;
  imports?: string[] | null;
  tags?: string[] | null;
}

export interface ProjectRecord {
  id: string;
  name: string;
  source_path: string;
  embed_provider: string;
  embed_model: string;
  embed_dims: number;
  git_available: boolean;
  git_repo_root: string | null;
  created_at: string;
  last_indexed_at: string | null;
  summary?: string | null;
  /** Populated from DB column `tech_stack` */
  tech_stack?: string[] | null;
  /** Populated from DB column `main_features` */
  main_features?: string[] | null;
}
