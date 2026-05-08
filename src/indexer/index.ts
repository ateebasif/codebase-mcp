import fs from "node:fs";

import { config } from "@/config";
import { isLikelyBinaryBuffer } from "@/utils/binary";
import {
  getFileHash,
  insertChunkEmbedding,
  replaceFileChunks,
  updateProjectEmbedDims,
  upsertFileIndex,
  wipeProjectIndex
} from "@/db/queries";
import { updateProjectIndexTimestamp, type ProjectRecord } from "@/db/registry";
import { getEmbedder } from "@/embedder/factory";
import { indexGitHistory } from "@/git/indexer";
import { chunkFile } from "@/indexer/chunker";
import { embedInBatches } from "@/indexer/embedder";
import { walkProject } from "@/indexer/walker";
import { sha256 } from "@/utils/hash";
import { logger } from "@/utils/logger";

export async function indexProject(project: ProjectRecord, full = false) {
  let p = project;
  if (p.embed_dims !== config.embedDims) {
    logger.warn("EMBED_DIMS mismatch; wiping indexed data for project", {
      project: p.id,
      stored: p.embed_dims,
      config: config.embedDims
    });
    await wipeProjectIndex(p.id);
    await updateProjectEmbedDims(p.id, config.embedDims);
    p = { ...p, embed_dims: config.embedDims };
  }

  const embedder = getEmbedder(p.embed_provider);
  const files = walkProject(p.source_path);
  let indexedFiles = 0;
  let indexedChunks = 0;

  for (const file of files) {
    try {
      const raw = fs.readFileSync(file.absPath);
      if (isLikelyBinaryBuffer(raw)) {
        logger.warn("index.skip_binary", { project: p.id, path: file.relPath });
        continue;
      }
      const content = raw.toString("utf8");
      const hash = sha256(content);
      const prevHash = await getFileHash(p.id, file.relPath);
      if (!full && prevHash === hash) continue;

      const { language, chunks } = chunkFile(file.absPath, file.relPath);
      if (chunks.length === 0) continue;

      const fileId = await upsertFileIndex(p.id, file.relPath, language, file.sizeBytes, hash);
      const chunkIds = await replaceFileChunks(
        p.id,
        fileId,
        chunks.map((chunk, idx) => ({ ...chunk, chunk_index: idx }))
      );

      const vectors = await embedInBatches(embedder, chunks.map((c) => c.content));
      for (let i = 0; i < chunkIds.length; i++) {
        await insertChunkEmbedding(chunkIds[i], vectors[i]);
      }

      indexedFiles += 1;
      indexedChunks += chunks.length;
    } catch (error) {
      logger.warn("index.file_failed", {
        project: p.id,
        path: file.relPath,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  try {
    await indexGitHistory(p);
  } catch (error) {
    logger.warn("index.git_failed", {
      project: p.id,
      error: error instanceof Error ? error.message : String(error)
    });
  }
  await updateProjectIndexTimestamp(p.id);
  logger.info("Index complete", { project: p.id, indexedFiles, indexedChunks });
}
