import fs from "node:fs";

import mammoth from "mammoth";

import type { ParsedDocBlock } from "./types.js";

type MammothMarkdown = {
  convertToMarkdown: (input: { buffer: Buffer }) => Promise<{ value: string }>;
};

export async function parseDocx(absPath: string): Promise<ParsedDocBlock[]> {
  const buffer = fs.readFileSync(absPath);
  const { convertToMarkdown } = mammoth as unknown as MammothMarkdown;
  const result = await convertToMarkdown({ buffer });
  const text = result.value;

  const sections: ParsedDocBlock[] = [];
  const headingRegex = /^#{1,3}\s+(.+)$/m;
  const parts = text.split(/(?=^#{1,3}\s)/m).filter((p: string) => p.trim());

  parts.forEach((part: string, i: number) => {
    const headingMatch = part.match(headingRegex);
    const name = headingMatch ? (headingMatch[1]?.trim() ?? null) : null;
    const content = part.trim();
    if (!content) return;
    sections.push({
      content,
      name,
      line_start: i + 1,
      line_end: i + 1,
    });
  });

  if (sections.length === 0 && text.trim()) {
    sections.push({
      content: text.trim(),
      name: null,
      line_start: 1,
      line_end: 1,
    });
  }

  return sections;
}
