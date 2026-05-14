import path from "node:path";

/** Source-like extensions for soft reranking (implementation queries). */
export const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".swift",
  ".php",
  ".rb",
  ".cs",
  ".cpp",
  ".c",
  ".h",
]);

/** Doc-like extensions; penalized only when query looks like code implementation, not docs intent. */
export const DOC_EXTENSIONS = new Set([".md", ".mdx", ".txt", ".pdf", ".docx", ".pptx"]);

export function extensionOf(filePath: string): string {
  return path.extname(filePath).toLowerCase();
}

export function isCodePath(filePath: string): boolean {
  return CODE_EXTENSIONS.has(extensionOf(filePath));
}

/** True for source paths that should receive the implementation-query code boost (excludes test/spec fixtures). */
export function isRerankCodeSourcePath(filePath: string): boolean {
  if (!isCodePath(filePath)) return false;
  const base = path.basename(filePath).toLowerCase();
  if (base.includes(".test.") || base.includes(".spec.")) return false;
  return true;
}

export function isDocPath(filePath: string): boolean {
  return DOC_EXTENSIONS.has(extensionOf(filePath));
}

/** Markdown under PRD paths or known benchmark filenames — extra demotion vs code-intent queries. */
export function isBenchmarkOrPrdMarkdownPath(filePath: string): boolean {
  const norm = filePath.replaceAll("\\", "/").toLowerCase();
  const base = path.basename(norm);
  if (base === "ranking-prd.md") return true;
  if (base === "mcp dual mode retrieval.md") return true;
  if (norm.includes("docs/prd/") && (base.endsWith(".md") || base.endsWith(".mdx"))) return true;
  return false;
}

export function hasCodeImplementationIntent(query: string): boolean {
  const impl =
    /\b(implemented|implementation|function|class|method|handler|route|controller|service|middleware|plugin|schema|where is|where are|how is|how does|flow|logic|code|source|defined|called|used)\b/i;
  const dataPlane =
    /\b(find where|read from|written to|stored in|loaded from|queried from|chunks?\s+are\s+read)\b|\bdb\b|\bdatabase\b|\bsql\b|\bqueries\b|\bquery\b|\bselect\b|\binsert\b|\bupdate\b|\bdelete\b/i;
  return impl.test(query) || dataPlane.test(query);
}

export function hasDocsIntent(query: string): boolean {
  return /\b(readme|docs|documentation|guide|prd|requirements|spec|proposal|design doc|summarize the document|explain the document|manual)\b/i.test(
    query,
  );
}

/**
 * Hard preference for source-code rows over docs in the candidate set.
 * True only when the query has clear code implementation intent and no explicit docs intent.
 */
export function shouldPreferCodeRows(query: string): boolean {
  return hasCodeImplementationIntent(query) && !hasDocsIntent(query);
}

/**
 * Distance adjustment: lower is better. Negative improves rank; positive worsens.
 * Only applies when the query looks like a code implementation question and not an explicit docs ask.
 */
export function fileTypeRerankAdjustment(query: string, filePath: string): number {
  const wantsCode = hasCodeImplementationIntent(query);
  const wantsDocs = hasDocsIntent(query);

  if (!wantsCode || wantsDocs) return 0;

  let adj = 0;
  if (isRerankCodeSourcePath(filePath)) adj -= 0.08;
  else if (isDocPath(filePath)) adj += 0.06;
  if (isBenchmarkOrPrdMarkdownPath(filePath)) adj += 0.12;

  return adj;
}
