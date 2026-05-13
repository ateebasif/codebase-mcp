export type { ProjectRecord } from "@/db/types";
export {
  deleteFileFromProject,
  deleteFilesNotInProject,
  findFileIdsByExportOverlap,
  getProjectByIdOrName,
  insertChunkEmbeddings,
  insertProject,
  listFileHashesForProject,
  upsertProject,
  listGitCommitHashes,
  listFilePathsForProject,
  listProjects,
  removeProject,
  searchChunks,
  searchGitEmbeddings,
  updateProjectGitMeta,
  updateProjectIndexTimestamp,
  updateProjectSummary
} from "@/db/queries";
