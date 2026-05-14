import fs from "node:fs";
import path from "node:path";

import { config } from "@/config";
import { isDocumentFilePath } from "@/indexer/doc-paths";
import { buildIgnoreMatcher } from "@/utils/ignore";

export interface FileEntry {
  absPath: string;
  relPath: string;
  sizeBytes: number;
}

export function walkProject(projectRoot: string): FileEntry[] {
  const results: FileEntry[] = [];
  const ig = buildIgnoreMatcher(projectRoot);

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absPath = path.join(dir, entry.name);
      const relPath = path.relative(projectRoot, absPath).replaceAll("\\", "/");
      if (!relPath || ig.ignores(relPath)) continue;

      if (entry.isDirectory()) {
        walk(absPath);
        continue;
      }
      if (!entry.isFile()) continue;

      const stat = fs.statSync(absPath);
      const maxBytes =
        (isDocumentFilePath(relPath) ? config.maxDocFileSizeKb : config.maxFileSizeKb) * 1024;
      if (stat.size > maxBytes) continue;
      results.push({ absPath, relPath, sizeBytes: stat.size });
    }
  }

  walk(projectRoot);
  return results;
}
