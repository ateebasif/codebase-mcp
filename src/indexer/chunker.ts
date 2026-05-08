import fs from "node:fs";
import path from "node:path";
import { Project, SyntaxKind } from "ts-morph";

import { config } from "@/config";
import { countTokens } from "@/utils/tokens";

export interface Chunk {
  chunk_type: string;
  name: string | null;
  content: string;
  line_start: number;
  line_end: number;
  token_count: number;
}

function languageFromPath(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext.startsWith(".")) return ext.slice(1);
  return "text";
}

function withHeader(
  relPath: string,
  chunkType: string,
  name: string | null,
  lineStart: number,
  lineEnd: number,
  body: string
) {
  const header = `// File: ${relPath} | Type: ${chunkType} | Name: ${name ?? "anonymous"} | Lines: ${lineStart}-${lineEnd}`;
  return `${header}\n${body}`.trim();
}

export function chunkFile(absPath: string, relPath: string): { language: string; chunks: Chunk[] } {
  const content = fs.readFileSync(absPath, "utf8");
  const language = languageFromPath(relPath);
  const chunks: Chunk[] = [];

  if (["ts", "tsx", "js", "jsx", "mts", "cts"].includes(language)) {
    try {
      const project = new Project({ useInMemoryFileSystem: true, skipAddingFilesFromTsConfig: true });
      const sourceFile = project.createSourceFile(relPath, content);
      const pushNode = (
        node: { getStartLineNumber(): number; getEndLineNumber(): number; getText(): string },
        type: string,
        name: string | null
      ) => {
        const text = withHeader(
          relPath,
          type,
          name,
          node.getStartLineNumber(),
          node.getEndLineNumber(),
          node.getText()
        );
        const tokens = countTokens(text);
        if (tokens < config.chunkMinTokens || tokens > config.chunkMaxTokens * 3) return;
        chunks.push({
          chunk_type: type,
          name,
          content: text,
          line_start: node.getStartLineNumber(),
          line_end: node.getEndLineNumber(),
          token_count: tokens
        });
      };

      for (const fn of sourceFile.getFunctions()) pushNode(fn, "function", fn.getName() ?? null);
      for (const iface of sourceFile.getInterfaces()) pushNode(iface, "interface", iface.getName());
      for (const alias of sourceFile.getTypeAliases()) pushNode(alias, "type", alias.getName());
      for (const klass of sourceFile.getClasses()) {
        pushNode(klass, "class", klass.getName() ?? null);
        for (const method of klass.getMethods()) {
          const methodName = `${klass.getName() ?? "Class"}.${method.getName()}`;
          pushNode(method, "method", methodName);
        }
      }
      for (const decl of sourceFile.getVariableStatements()) {
        for (const d of decl.getDeclarations()) {
          const init = d.getInitializer();
          if (!init) continue;
          if (
            init.getKind() === SyntaxKind.ArrowFunction ||
            init.getKind() === SyntaxKind.FunctionExpression ||
            init.getKind() === SyntaxKind.ObjectLiteralExpression
          ) {
            pushNode(d, "block", d.getName());
          }
        }
      }
    } catch {
      /* Invalid or unsupported syntax — fall through to paragraph chunking below. */
    }
  }

  if (chunks.length === 0) {
    const paragraphs = content.split(/\n\s*\n/g);
    let cursor = 1;
    for (const block of paragraphs) {
      const text = block.trim();
      if (!text) {
        cursor += 1;
        continue;
      }
      const lineCount = text.split("\n").length;
      const withMeta = withHeader(relPath, "text", null, cursor, cursor + lineCount - 1, text);
      const tokens = countTokens(withMeta);
      if (tokens >= config.chunkMinTokens) {
        chunks.push({
          chunk_type: "text",
          name: null,
          content: withMeta,
          line_start: cursor,
          line_end: cursor + lineCount - 1,
          token_count: tokens
        });
      }
      cursor += lineCount + 1;
    }
  }

  return { language, chunks };
}
