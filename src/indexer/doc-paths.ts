import path from "node:path";

export const DOCUMENT_EXTENSIONS = [".pdf", ".docx", ".pptx"] as const;

export function isDocumentFilePath(relPath: string): boolean {
  const ext = path.extname(relPath).toLowerCase();
  return (DOCUMENT_EXTENSIONS as readonly string[]).includes(ext);
}
