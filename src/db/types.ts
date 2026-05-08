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
}
