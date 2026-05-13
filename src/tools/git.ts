import { execFileSync } from "node:child_process";
import { z } from "zod";

import { checkGitAvailability } from "@/git/detect";
import type { ProjectRecord } from "@/db/types";
import { getProjectByIdOrName, updateProjectGitMeta } from "@/db/registry";
import type { ProjectSession } from "@/state/session";

/**
 * Uses stored git root when present; otherwise detects from `source_path` and persists to DB.
 */
async function resolveGitRepoRoot(record: ProjectRecord): Promise<string | null> {
  if (record.git_repo_root) return record.git_repo_root;
  const g = await checkGitAvailability(record.source_path);
  if (!g.repoRoot) return null;
  await updateProjectGitMeta(record.id, g.hasCommits, g.repoRoot);
  return g.repoRoot;
}

function git(projectRoot: string, args: string[]): string {
  try {
    return execFileSync("git", ["-C", projectRoot, ...args], {
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024
    });
  } catch (e: unknown) {
    const err = e as { stderr?: Buffer; message?: string };
    throw new Error(err.stderr?.toString() || err.message || "git failed", {
      cause: e
    });
  }
}

/** Phrases that mean “show recent commits”, not “search for this substring in one-line summaries”. */
function isBroadListIntent(q: string): boolean {
  const s = q.trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return true;
  return [
    /^all commits?$/,
    /^all$/,
    /^commits?$/,
    /^recent$/,
    /^history$/,
    /^show( all)?( commits?)?$/,
    /^list( all)?( commits?)?$/,
    /^git log$/,
    /^last( \d+)? commits?$/,
    /^recent commits?$/,
    /^full history$/,
    /^everything$/,
    /^log$/,
    /^entries$/
  ].some((re) => re.test(s));
}

/** Likely a sentence/question — commit subjects won’t match; fall back to recent commits with a note. */
function looksLikeNaturalLanguageQuestion(q: string): boolean {
  const s = q.trim();
  if (!s) return false;
  if (/\?/.test(s)) return true;
  if (/^(what|who|when|where|why|how|can you|could you|please|show me|tell me|give me|i want|display)/i.test(s))
    return true;
  return s.split(/\s+/).filter(Boolean).length >= 6;
}

export type GitLogPayload =
  | { available: false; reason: string; source_path: string }
  | {
      commits: string[];
      note?: string;
      hint?: string;
      keywordFilter?: string;
    };

function jsonPayload(payload: GitLogPayload): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

export function registerGitTools(server: any, session: ProjectSession) {
  server.tool(
    "git_log",
    "Lists or searches commits (git log --oneline). Omit query, use empty query, or phrases like \"all commits\" / \"recent\" for latest commits. Other queries filter by substring on the one-line summary only.",
    {
      query: z.string().optional().default(""),
      project: z.string().optional(),
      file_path: z.string().optional(),
      top_k: z.number().int().optional().default(8)
    },
    async ({ query, project, file_path, top_k }: { query?: string; project?: string; file_path?: string; top_k?: number }) => {
      const target = session.resolveProject(project);
      const record = await getProjectByIdOrName(target);
      if (!record) throw new Error(`Project not found: ${target}`);
      const repoRoot = await resolveGitRepoRoot(record);
      if (!repoRoot) {
        return jsonPayload({
          available: false,
          reason: "No git repository at project source_path (or git not installed)",
          source_path: record.source_path
        });
      }

      const q = (query ?? "").trim();
      const k = top_k ?? 8;
      const applyKeywordFilter = Boolean(q) && !isBroadListIntent(q);
      const fetchN = applyKeywordFilter ? Math.min(k * 5, 500) : Math.min(Math.max(k, 50), 500);

      const raw = git(repoRoot, ["log", "--oneline", "-n", String(fetchN), "--", file_path ?? "."]);
      const lines = raw.split("\n").filter(Boolean);

      if (lines.length === 0) {
        return jsonPayload({
          commits: [],
          hint: "No commits returned by git log (empty repo or shallow clone with no fetched refs)."
        });
      }

      let filtered = applyKeywordFilter
        ? lines.filter((line) => line.toLowerCase().includes(q.toLowerCase()))
        : lines;

      let note: string | undefined;
      if (applyKeywordFilter && filtered.length === 0 && looksLikeNaturalLanguageQuestion(q)) {
        filtered = lines;
        note =
          "No commit summary matched your phrase (search is substring on `git log --oneline` only). Showing recent commits instead.";
      } else if (applyKeywordFilter && filtered.length === 0) {
        return jsonPayload({
          commits: [],
          keywordFilter: q,
          hint: `No one-line summary contained "${q}". Try a shorter keyword, or omit query / use "all commits" for recent history.`
        });
      }

      const commits = filtered.slice(0, k);
      const payload: GitLogPayload = { commits, ...(note ? { note } : {}) };
      return jsonPayload(payload);
    }
  );

  server.tool(
    "git_file_history",
    "List commits that touched a given file path (relative to repo root).",
    { file_path: z.string().min(1), project: z.string().optional(), limit: z.number().int().optional().default(20) },
    async ({ file_path, project, limit }: { file_path: string; project?: string; limit?: number }) => {
      const target = session.resolveProject(project);
      const record = await getProjectByIdOrName(target);
      if (!record) throw new Error(`Project not found: ${target}`);
      const repoRoot = await resolveGitRepoRoot(record);
      if (!repoRoot) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ available: false, reason: "No git repository", source_path: record.source_path }, null, 2)
            }
          ]
        };
      }
      const raw = git(repoRoot, ["log", "--oneline", "-n", String(limit ?? 20), "--", file_path]);
      return { content: [{ type: "text", text: raw.trim() }] };
    }
  );

  server.tool(
    "git_show_diff",
    "Show a commit patch (optional path scope).",
    { commit_hash: z.string().min(1), project: z.string().optional(), file_path: z.string().optional() },
    async ({ commit_hash, project, file_path }: { commit_hash: string; project?: string; file_path?: string }) => {
      const target = session.resolveProject(project);
      const record = await getProjectByIdOrName(target);
      if (!record) throw new Error(`Project not found: ${target}`);
      const repoRoot = await resolveGitRepoRoot(record);
      if (!repoRoot) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ available: false, reason: "No git repository", source_path: record.source_path }, null, 2)
            }
          ]
        };
      }
      const args = ["show", commit_hash, "--no-color"];
      if (file_path) args.push("--", file_path);
      const raw = git(repoRoot, args);
      return { content: [{ type: "text", text: raw.trim() }] };
    }
  );
}
