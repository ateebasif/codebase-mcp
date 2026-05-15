import fs from "node:fs";
import path from "node:path";

import { config } from "@/config";
import { isLikelyBinaryBuffer } from "@/utils/binary";
import {
  deleteFileFromProject,
  deleteFilesNotInProject,
  insertChunkEmbeddings,
  listFileHashesForProject,
  listFilePathsForProject,
  replaceFileChunks,
  updateProjectEmbedDims,
  updateProjectSummary,
  upsertFileIndex,
  wipeProjectIndex,
} from "@/db/queries";
import {
  getProjectByIdOrName,
  updateProjectIndexTimestamp,
  type ProjectRecord,
} from "@/db/registry";
import { getEmbedder } from "@/embedder/factory";
import { indexGitHistory } from "@/git/indexer";
import { chunkFileAsync } from "@/indexer/chunker";
import { buildFileChunkInserts } from "@/indexer/embed-rows";
import { isDocumentFilePath } from "@/indexer/doc-paths";
import { embedInBatches } from "@/indexer/embedder";
import { isUsableProjectSummary, summarizeFile, summarizeProject } from "@/indexer/summarizer";
import { indexNotionProject, isNotionProject } from "@/indexer/notion/indexer";
import { walkProject } from "@/indexer/walker";
import { sha256, sha256Buffer } from "@/utils/hash";
import { logger } from "@/utils/logger";

function samplePathScore(rel: string): number {
  const lower = rel.toLowerCase();
  let s = 0;
  if (lower.endsWith("readme.md")) s += 100;
  if (lower.endsWith("package.json")) s += 90;
  if (/\/index\.(ts|tsx|js|mts|cts)$/i.test(rel)) s += 80;
  if (lower.endsWith("main.ts") || lower.endsWith("main.tsx")) s += 70;
  if (lower.includes("server.ts") || lower.includes("server.tsx")) s += 55;
  if (lower.endsWith("app.ts") || lower.endsWith("app.tsx")) s += 45;
  return s;
}

function pickSampleRelativePaths(relPaths: string[], max = 10): string[] {
  return [...relPaths]
    .sort((a, b) => samplePathScore(b) - samplePathScore(a))
    .slice(0, max);
}

function readSampleContents(root: string, rels: string[]): string[] {
  const out: string[] = [];
  for (const rel of rels) {
    try {
      const full = path.join(root, rel);
      const buf = fs.readFileSync(full);
      if (isLikelyBinaryBuffer(buf)) continue;
      out.push(`// ${rel}\n${buf.toString("utf8")}`);
    } catch {
      /* skip missing/unreadable */
    }
  }
  return out;
}

const projectIndexRuns = new Map<string, Promise<void>>();

export async function indexProject(project: ProjectRecord, full = false): Promise<void> {
  const existingRun = projectIndexRuns.get(project.id);
  if (existingRun) {
    logger.info("Index already running; waiting for existing run", {
      project: project.id,
    });
    await existingRun;
    return;
  }

  const run = indexProjectUnlocked(project, full);
  projectIndexRuns.set(project.id, run);
  try {
    await run;
  } finally {
    if (projectIndexRuns.get(project.id) === run) {
      projectIndexRuns.delete(project.id);
    }
  }
}

async function indexProjectUnlocked(project: ProjectRecord, full = false): Promise<void> {
  let p = project;
  if (p.embed_dims !== config.embedDims) {
    logger.warn("EMBED_DIMS mismatch; wiping indexed data for project", {
      project: p.id,
      stored: p.embed_dims,
      config: config.embedDims,
    });
    await wipeProjectIndex(p.id);
    await updateProjectEmbedDims(p.id, config.embedDims);
    p = { ...p, embed_dims: config.embedDims };
  }

  if (isNotionProject(p)) {
    const { indexedFiles, indexedChunks } = await indexNotionProject(p, full);
    await updateProjectIndexTimestamp(p.id);
    logger.info("Index complete", { project: p.id, indexedFiles, indexedChunks });
    return;
  }

  const embedder = getEmbedder(p.embed_provider);
  const files = walkProject(p.source_path);
  const sourcePaths = files.map((file) => file.relPath);
  if (config.indexProgressLog) {
    logger.info("index.start", {
      project: p.id,
      full,
      source_path: p.source_path,
      fileCount: files.length,
    });
  }
  const existingFiles = new Map(
    (await listFileHashesForProject(p.id)).map((file) => [file.path, file])
  );
  await deleteFilesNotInProject(p.id, sourcePaths);
  let indexedFiles = 0;
  let indexedChunks = 0;

  let headProject: ProjectRecord = (await getProjectByIdOrName(p.id)) ?? p;
  if (config.summaryEnabled && embedder.providerName === "ollama" && !isUsableProjectSummary(headProject.summary)) {
    const tree = sourcePaths.slice(0, 1200).join("\n");
    const samplePaths = pickSampleRelativePaths(sourcePaths);
    const samples = readSampleContents(p.source_path, samplePaths);
    const projMeta = await summarizeProject(p.name, tree, samples, embedder);
    if (projMeta) {
      await updateProjectSummary(
        p.id,
        projMeta.summary,
        projMeta.techStack,
        projMeta.mainFeatures,
      );
      headProject = {
        ...headProject,
        summary: projMeta.summary,
        tech_stack: projMeta.techStack,
        main_features: projMeta.mainFeatures,
      };
    } else {
      await updateProjectSummary(p.id, "", [], []);
      headProject = {
        ...headProject,
        summary: null,
        tech_stack: null,
        main_features: null,
      };
    }
  }

  for (const file of files) {
    try {
      const raw = fs.readFileSync(file.absPath);
      const isDoc = isDocumentFilePath(file.relPath);

      if (!isDoc && isLikelyBinaryBuffer(raw)) {
        await deleteFileFromProject(p.id, file.relPath);
        logger.warn("index.skip_binary", { project: p.id, path: file.relPath });
        continue;
      }

      const contentUtf8 = raw.toString("utf8");
      const hash = isDoc ? sha256Buffer(raw) : sha256(contentUtf8);
      const prevFile = existingFiles.get(file.relPath);
      const prevHash = prevFile?.hash ?? null;
      if (!full && prevHash === hash) continue;

      const { language, chunks, metadata } = await chunkFileAsync(file.absPath, file.relPath);
      if (chunks.length === 0) {
        await deleteFileFromProject(p.id, file.relPath);
        continue;
      }

      const summarizeSource = isDoc
        ? chunks.map((c) => c.content).join("\n\n").slice(0, 12_000)
        : contentUtf8;

      const fileSummary =
        (await summarizeFile(file.relPath, summarizeSource, metadata.exports, embedder)) ??
        prevFile?.summary ??
        null;

      const fileId = await upsertFileIndex(
        p.id,
        file.relPath,
        language,
        file.sizeBytes,
        hash,
        {
          summary: fileSummary,
          exports: metadata.exports,
          imports: metadata.imports,
          tags: metadata.tags,
        },
      );

      const rowsForDb = buildFileChunkInserts(
        {
          projectName: headProject.name,
          projectSummary: headProject.summary ?? null,
          relPath: file.relPath,
          fileSummary,
        },
        chunks,
      );

      const chunkIds = await replaceFileChunks(p.id, fileId, rowsForDb);

      const vectors = await embedInBatches(
        embedder,
        rowsForDb.map((c) => c.content),
      );
      for (let i = 0; i < vectors.length; i++) {
        const v = vectors[i];
        if (!v || v.length !== config.embedDims) {
          throw new Error(
            `Embedding dimension mismatch for ${file.relPath}: got ${v?.length ?? 0}, expected ${config.embedDims}`,
          );
        }
      }
      await insertChunkEmbeddings(
        chunkIds.map((chunkId, i) => ({ chunkId, embedding: vectors[i]! })),
      );

      indexedFiles += 1;
      indexedChunks += rowsForDb.length;
      if (config.indexProgressLog) {
        const embedBatches = Math.ceil(rowsForDb.length / Math.max(1, config.embedBatchSize));
        logger.info("index.file", {
          project: p.id,
          path: file.relPath,
          logicalChunks: chunks.length,
          embedRows: rowsForDb.length,
          embedBatches,
          indexedFiles,
          indexedChunksRunning: indexedChunks,
          filesTotal: files.length,
        });
      }
    } catch (error) {
      logger.warn("index.file_failed", {
        project: p.id,
        path: file.relPath,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  try {
    if (config.indexProgressLog) {
      logger.info("index.git_phase", {
        project: p.id,
        git_available: p.git_available,
        git_repo_root: p.git_repo_root ?? null,
      });
    }
    await indexGitHistory(p);
  } catch (error) {
    logger.warn("index.git_failed", {
      project: p.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  headProject = (await getProjectByIdOrName(p.id)) ?? headProject;
  if (config.summaryEnabled && embedder.providerName === "ollama" && !isUsableProjectSummary(headProject.summary)) {
    const paths = await listFilePathsForProject(p.id);
    const tree = paths.slice(0, 1200).join("\n");
    const samplePaths = pickSampleRelativePaths(paths);
    const samples = readSampleContents(p.source_path, samplePaths);
    const projMeta = await summarizeProject(p.name, tree, samples, embedder);
    if (projMeta) {
      await updateProjectSummary(
        p.id,
        projMeta.summary,
        projMeta.techStack,
        projMeta.mainFeatures,
      );
    } else {
      await updateProjectSummary(p.id, "", [], []);
    }
  }

  await updateProjectIndexTimestamp(p.id);
  logger.info("Index complete", { project: p.id, indexedFiles, indexedChunks });
}
