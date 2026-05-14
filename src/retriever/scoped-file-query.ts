/** Regex escape for stripping literal file paths from natural-language queries. */
export function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * When retrieval is scoped to one file, strip filename and boilerplate so the
 * embedder focuses on the in-file topic (e.g. "read_file").
 */
export function buildScopedInFileQuery(query: string, scopedPath: string): string {
  const basename = scopedPath.split("/").pop() ?? scopedPath;

  let q = query;

  const pathRe = new RegExp(escapeRegexLiteral(scopedPath), "gi");
  const basenameRe = new RegExp(escapeRegexLiteral(basename), "gi");

  q = q.replace(pathRe, " ");
  q = q.replace(basenameRe, " ");

  q = q.replace(/\bwhat does it say about\b/gi, " ");
  q = q.replace(/\bwhat does\b/gi, " ");
  q = q.replace(/\bsay about\b/gi, " ");
  q = q.replace(/\bin the file\b/gi, " ");
  q = q.replace(/\bfrom this file\b/gi, " ");
  q = q.replace(/\buse only this file\b/gi, " ");
  q = q.replace(/\bonly this file\b/gi, " ");
  q = q.replace(/\bin the exact file\b/gi, " ");
  q = q.replace(/\bexact file\b/gi, " ");

  q = q.replace(/\s+/g, " ").trim();
  q = q.replace(/[?.,!;:]+$/g, "").trim();

  return q.length > 0 ? q : query;
}

export function normalizeIdentifierToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_]/g, "");
}

export function extractImportantQueryTerms(query: string): string[] {
  const raw = query.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) ?? [];

  const stop = new Set([
    "what",
    "does",
    "say",
    "about",
    "file",
    "from",
    "this",
    "only",
    "the",
    "how",
    "where",
    "which",
    "with",
    "and",
    "for",
    "into",
    "inside",
  ]);

  return [
    ...new Set(
      raw
        .map(normalizeIdentifierToken)
        .filter((term) => term.length > 1 && !stop.has(term)),
    ),
  ];
}

/** Stronger cap so lexical wins over small cosine gaps inside one scoped file. */
const LEXICAL_MAX_BONUS = 0.85;

function termWordBoundaryRegex(term: string): RegExp {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${esc}\\b`, "i");
}

export function lexicalScopedFileAdjustment(
  query: string,
  row: { content: string; name: string | null },
): number {
  const terms = extractImportantQueryTerms(query);
  if (terms.length === 0) return 0;

  const content = row.content.toLowerCase();
  const name = row.name?.toLowerCase() ?? "";

  let adjustment = 0;

  for (const term of terms) {
    const tick = `\`${term}\``.toLowerCase();
    if (content.includes(tick)) {
      adjustment -= 0.26;
    } else if (termWordBoundaryRegex(term).test(content)) {
      adjustment -= 0.14;
    } else if (content.includes(term)) {
      adjustment -= 0.07;
    }
    if (name.includes(term)) adjustment -= 0.05;
  }

  return Math.max(adjustment, -LEXICAL_MAX_BONUS);
}
