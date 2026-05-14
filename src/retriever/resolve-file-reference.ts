import path from "node:path";

export type FileReferenceConfidence = "exact" | "case_insensitive" | "basename";

export type AmbiguousResolutionSource = "basename_duplicate" | "multi_basename";

export type ResolveFileReferenceResult =
  | { status: "resolved"; path: string; confidence: FileReferenceConfidence; reason: string }
  | { status: "ambiguous"; candidates: string[]; reason: string; source: AmbiguousResolutionSource }
  | { status: "none" };

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Extract double-quoted and single-quoted segments from the query. */
function extractQuotedStrings(q: string): string[] {
  const out: string[] = [];
  const dq = q.matchAll(/"([^"]+)"/g);
  for (const m of dq) out.push(m[1]!.trim());
  const sq = q.matchAll(/'([^']+)'/g);
  for (const m of sq) out.push(m[1]!.trim());
  return out.filter(Boolean);
}

function norm(s: string): string {
  return s.replace(/\\/g, "/").trim();
}

/**
 * Resolve a user query to at most one indexed file path when the query clearly references a file.
 * High precision only: no fuzzy token↔basename partial matching (that breaks general semantic questions).
 */
export function resolveFileReference(query: string, indexedPaths: string[]): ResolveFileReferenceResult {
  const q = norm(query);
  if (!q || indexedPaths.length === 0) return { status: "none" };

  const paths = [...indexedPaths].map(norm);
  const uniquePaths = [...new Set(paths)];

  type Scored = { path: string; score: number; confidence: FileReferenceConfidence; reason: string };
  const scored: Scored[] = [];

  // 1) Quoted strings — strong signal; match to indexed path (exact, suffix, or path ends with quoted rel)
  for (const raw of extractQuotedStrings(query)) {
    const t = norm(raw);
    if (!t) continue;
    for (const p of uniquePaths) {
      if (p === t || p.endsWith("/" + t) || p.endsWith(t)) {
        scored.push({ path: p, score: 120 + p.length, confidence: "exact", reason: "Quoted path matched indexed file" });
      } else if (p.toLowerCase() === t.toLowerCase() || p.toLowerCase().endsWith("/" + t.toLowerCase())) {
        scored.push({
          path: p,
          score: 115 + p.length,
          confidence: "case_insensitive",
          reason: "Quoted path matched case-insensitively",
        });
      }
    }
  }

  // 2) Exact substring (query contains full relative path as stored)
  for (const p of uniquePaths) {
    if (!p) continue;
    if (q.includes(p)) {
      scored.push({ path: p, score: 100 + p.length, confidence: "exact", reason: "Query contains full indexed path" });
    }
  }

  // 3) Case-insensitive full path contained in query
  const lowerQ = q.toLowerCase();
  for (const p of uniquePaths) {
    if (!p) continue;
    if (lowerQ.includes(p.toLowerCase()) && !q.includes(p)) {
      scored.push({
        path: p,
        score: 85 + p.length,
        confidence: "case_insensitive",
        reason: "Query contains indexed path (case-insensitive)",
      });
    }
  }

  // 4) Basename: query contains basename as a distinct segment (word boundaries around basename)
  const basenameMatches = new Map<string, string[]>();
  for (const p of uniquePaths) {
    const base = path.basename(p);
    if (!base || base.length < 2) continue;
    const re = new RegExp(`(?:^|[\\s/"'])(${escapeRegex(base)})(?:$|[\\s/"'])`, "i");
    if (re.test(q)) {
      const arr = basenameMatches.get(base.toLowerCase()) ?? [];
      arr.push(p);
      basenameMatches.set(base.toLowerCase(), arr);
    }
  }

  const basenameResolved: string[] = [];
  for (const [, group] of basenameMatches) {
    if (group.length > 1) {
      return {
        status: "ambiguous",
        candidates: [...group].sort(),
        reason: `Multiple indexed files share the same basename referenced in the query`,
        source: "basename_duplicate",
      };
    }
    basenameResolved.push(group[0]!);
  }
  const distinctBasenamePaths = [...new Set(basenameResolved)];
  if (distinctBasenamePaths.length > 1) {
    return {
      status: "ambiguous",
      candidates: distinctBasenamePaths.sort(),
      reason: "Query appears to reference multiple distinct files by basename",
      source: "multi_basename",
    };
  }
  if (distinctBasenamePaths.length === 1) {
    const p = distinctBasenamePaths[0]!;
    scored.push({ path: p, score: 70 + p.length, confidence: "basename", reason: "Query references file basename uniquely" });
  }

  if (scored.length === 0) return { status: "none" };

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0]!;
  const tied = scored.filter((s) => s.score === best.score && s.path !== best.path);
  if (tied.length > 0) {
    // Do not block retrieval on equal-strength ties; let semantic search handle it.
    return { status: "none" };
  }

  return { status: "resolved", path: best.path, confidence: best.confidence, reason: best.reason };
}
