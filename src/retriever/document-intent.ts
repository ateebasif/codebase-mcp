/**
 * Heuristic: user wants the whole indexed document (ordered chunks), not cross-repo semantic hits.
 */
export function documentIntent(query: string): boolean {
  const q = query.toLowerCase();
  if (q.length < 8) return false;
  const phrases = [
    "full document",
    "entire document",
    "entire file",
    "whole file",
    "whole document",
    "complete document",
    "complete file",
    "all pages",
    "page by page",
    "every page",
    "show contents",
    "full text",
    "read the pdf",
    "read the doc",
    "read the document",
    "dump the",
    "print the entire",
  ];
  return phrases.some((p) => q.includes(p));
}
