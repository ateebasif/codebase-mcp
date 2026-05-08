import { execFileSync } from "node:child_process";

export interface GitAvailability {
  gitInstalled: boolean;
  isGitRepo: boolean;
  hasCommits: boolean;
  repoRoot: string | null;
}

function gitOutput(args: string[]): string | null {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
  } catch {
    return null;
  }
}

export async function checkGitAvailability(projectPath: string): Promise<GitAvailability> {
  if (gitOutput(["--version"]) === null) {
    return { gitInstalled: false, isGitRepo: false, hasCommits: false, repoRoot: null };
  }

  const repoRoot = gitOutput(["-C", projectPath, "rev-parse", "--show-toplevel"]);
  if (!repoRoot) {
    return { gitInstalled: true, isGitRepo: false, hasCommits: false, repoRoot: null };
  }

  const count = gitOutput(["-C", repoRoot, "rev-list", "--count", "HEAD"]);
  const hasCommits = count !== null && Number(count) > 0;

  return { gitInstalled: true, isGitRepo: true, hasCommits, repoRoot };
}
