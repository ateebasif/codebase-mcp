import fs from "node:fs";

import { PDFParse } from "pdf-parse";

import type { ParsedDocBlock } from "./types.js";

export async function parsePdf(absPath: string): Promise<ParsedDocBlock[]> {
  const buffer = fs.readFileSync(absPath);
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const parseOpts = {
      disableNormalization: true,
      lineEnforce: false,
    } as const;
    const data = await parser.getText(parseOpts);
    const cleanPageText = (t: string) => t.replace(/\s+$/u, "");
    const fromPages = data.pages
      .map((p) => ({
        content: cleanPageText(p.text),
        name: `Page ${p.num}`,
        line_start: p.num,
        line_end: p.num,
      }))
      .filter((b) => b.content.length > 0);
    if (fromPages.length > 0) return fromPages;

    const pages = data.text
      .split(/\f/)
      .map((p: string) => cleanPageText(p))
      .filter((p: string) => p.length > 0);
    return pages.map((content: string, i: number) => ({
      content,
      name: `Page ${i + 1}`,
      line_start: i + 1,
      line_end: i + 1,
    }));
  } finally {
    await parser.destroy();
  }
}
