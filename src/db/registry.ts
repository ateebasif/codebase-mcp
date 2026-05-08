export type { ProjectRecord } from "@/db/types";
export {
  getProjectByIdOrName,
  insertProject,
  upsertProject,
  listFilePathsForProject,
  listProjects,
  removeProject,
  searchChunks,
  searchGitEmbeddings,
  updateProjectGitMeta,
  updateProjectIndexTimestamp
} from "@/db/queries";
