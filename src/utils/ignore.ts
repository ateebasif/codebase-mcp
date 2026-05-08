import fs from "node:fs";
import path from "node:path";
import ignore from "ignore";

import { config } from "@/config";

export function buildIgnoreMatcher(projectRoot: string) {
  const ig = ignore();
  ig.add(config.ignorePatterns);

  const gitignore = path.join(projectRoot, ".gitignore");
  if (fs.existsSync(gitignore)) {
    ig.add(fs.readFileSync(gitignore, "utf8"));
  }
  return ig;
}
