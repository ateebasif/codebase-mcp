import { parseOffice } from "officeparser";

import type { ParsedDocBlock } from "./types.js";

export async function parsePptx(absPath: string): Promise<ParsedDocBlock[]> {
  const ast = await parseOffice(absPath);
  const text = ast.toText();

  const slides = text
    .split(/\n{3,}/)
    .map((s: string) => s.trim())
    .filter((s: string) => s.length > 0);

  return slides.map((content: string, i: number) => {
    const firstLine = content.split("\n")[0]?.trim() ?? null;
    const name =
      firstLine && firstLine.length < 100
        ? `Slide ${i + 1} — ${firstLine}`
        : `Slide ${i + 1}`;
    return {
      content,
      name,
      line_start: i + 1,
      line_end: i + 1,
    };
  });
}
