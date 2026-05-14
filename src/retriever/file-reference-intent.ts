/**
 * True when the query likely refers to a concrete path or filename (high precision).
 * Used to avoid narrowing `auto` retrieval on incidental word overlaps with basenames.
 */
export function hasExplicitFileReferenceIntent(query: string): boolean {
  if (/"[^"]+"|'[^']+'/.test(query)) return true;
  if (
    /\b[\w .@()\-\\/]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|json|md|pdf|docx|pptx|txt|csv|ya?ml|sql|rs|go|java|kt|swift)\b/i.test(
      query,
    )
  ) {
    return true;
  }
  if (
    /[\w.-]+\/[\w./@() -]+\.\w{2,10}\b/i.test(query) ||
    /[\w.-]+\\[\w.\\@() -]+\.\w{2,10}\b/i.test(query)
  ) {
    return true;
  }
  const fileAction = /\b(?:open|read|show|display|summarize|summarise|contents?\s+of|inside|from\s+file|exact\s+file|file\s+named)\b/i.test(
    query,
  );
  const hasExtension = /\.(?:pdf|docx|pptx|ts|tsx|js|jsx|json|md|ya?ml)\b/i.test(query);
  return fileAction && hasExtension;
}
