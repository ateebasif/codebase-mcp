import { execFileSync } from "node:child_process";

import { config } from "@/config";

const SKIP_PATTERNS = [
  /^Merge pull request/i,
  /^Merge branch/i,
  /^chore: bump/i,
  /^chore: update dep/i,
  /^chore\(release\)/i,
  /^v?\d+\.\d+\.\d+$/
];

export interface GitCommitRow {
  hash: string;
  short_hash: string;
  author: string;
  committed_at: string;
  message: string;
  body: string;
}

export async function extractRecentCommits(repoRoot: string, limit = config.gitMaxCommits): Promise<GitCommitRow[]> {
  const format = "%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%b%x1e";
  let output: string;
  try {
    output = execFileSync(
      "git",
      ["-C", repoRoot, "log", "-n", String(limit), `--pretty=format:${format}`],
      { encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }
    );
  } catch {
    return [];
  }
  return output
    .split("\x1e")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [hash, short_hash, author, committed_at, message, body] = line.split("\x1f");
      return { hash, short_hash, author, committed_at, message, body };
    })
    .filter((row) => !SKIP_PATTERNS.some((pattern) => pattern.test(row.message)));
}

export async function extractDiffForCommit(repoRoot: string, commitHash: string): Promise<string> {
  let diff: string;
  try {
    diff = execFileSync("git", ["-C", repoRoot, "show", commitHash, "--format=", "--no-color"], {
      encoding: "utf8",
      maxBuffer: config.gitMaxDiffBytes * 2
    });
  } catch {
    return "";
  }
  if (Buffer.byteLength(diff, "utf8") > config.gitMaxDiffBytes) return "";
  return diff;
}
