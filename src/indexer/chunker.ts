import fs from "node:fs";
import path from "node:path";
import { Project, SyntaxKind, type SourceFile } from "ts-morph";

import { config } from "@/config";
import { isDocumentFilePath } from "@/indexer/doc-paths";
import { parseDocx, parsePdf, parsePptx } from "./parsers/index.js";
import type { ParsedDocBlock } from "./parsers/types.js";
import { countTokens } from "@/utils/tokens";

export interface Chunk {
  chunk_type: string;
  name: string | null;
  /** Source text only; context header is applied before embedding. */
  content: string;
  line_start: number;
  line_end: number;
  token_count: number;
}

export interface ChunkerResult {
  language: string;
  chunks: Chunk[];
  metadata: {
    exports: string[];
    imports: string[];
    tags: string[];
  };
}

const PATH_TAG_SKIP = new Set([
  "src",
  "lib",
  "app",
  "packages",
  "test",
  "tests",
  "__tests__",
  "node_modules",
  "."
]);

function languageFromPath(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext.startsWith(".")) return ext.slice(1);
  return "text";
}

function splitCamelCase(name: string): string[] {
  const spaced = name
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase();
  return spaced.split(/\s+/).filter(Boolean);
}

function importModuleKey(spec: string): string {
  const s = spec.replace(/^["']|["']$/g, "");
  if (s.startsWith(".") || s.startsWith("/")) {
    const base = path.basename(s);
    return base.replace(/\.(tsx?|jsx?|mjs|cjs|mts|cts)$/i, "") || base;
  }
  if (s.startsWith("@")) {
    const parts = s.split("/");
    if (parts.length >= 2 && parts[0].startsWith("@")) return `${parts[0]}/${parts[1]}`;
    return parts[0] ?? s;
  }
  return s.split("/")[0] ?? s;
}

function addFrameworkImportTags(spec: string, tags: Set<string>): void {
  const s = spec.replace(/^["']|["']$/g, "");
  if (s.startsWith("@nestjs/")) tags.add("nestjs");
  const head = s.split("/")[0] ?? "";
  if (head === "express") tags.add("express");
  if (head === "stripe") tags.add("stripe");
  if (head.startsWith("firebase")) tags.add("firebase");
}

function addPathPatternTags(relPath: string, tags: Set<string>): void {
  const lower = relPath.replace(/\\/g, "/").toLowerCase();
  if (lower.includes(".controller.")) tags.add("controller");
  if (lower.includes(".service.")) tags.add("service");
  if (lower.includes(".guard.")) tags.add("guard");
  if (lower.includes(".middleware.")) tags.add("middleware");
  if (lower.includes(".dto.")) tags.add("dto");
  if (lower.includes(".entity.")) tags.add("entity");
  if (lower.includes(".model.")) tags.add("model");
  if (lower.includes(".test.") || lower.includes(".spec.")) tags.add("test");
}

function pathSegmentTags(relPath: string): string[] {
  const norm = relPath.replace(/\\/g, "/");
  const parts = norm.split("/").filter(Boolean);
  if (parts.length === 0) return [];
  const file = parts[parts.length - 1]!;
  const stem = path.parse(file).name;
  const dirs = parts.slice(0, -1).filter((d) => !PATH_TAG_SKIP.has(d));
  const out: string[] = [];
  for (const d of dirs) out.push(d.toLowerCase());
  out.push(stem.toLowerCase());
  return out;
}

function collectTsMetadata(sourceFile: SourceFile, relPath: string) {
  const exportsArr: string[] = [];
  const importsSet = new Set<string>();
  const tags = new Set<string>();

  for (const [name] of sourceFile.getExportedDeclarations()) {
    exportsArr.push(name);
  }

  for (const imp of sourceFile.getImportDeclarations()) {
    const spec = imp.getModuleSpecifierValue();
    if (!spec) continue;
    importsSet.add(importModuleKey(spec));
    addFrameworkImportTags(spec, tags);
  }

  for (const seg of pathSegmentTags(relPath)) tags.add(seg);
  addPathPatternTags(relPath, tags);

  for (const ex of exportsArr) {
    for (const part of splitCamelCase(ex)) tags.add(part);
  }

  exportsArr.sort();
  const imports = [...importsSet].sort();
  const tagsSorted = [...tags].sort();
  return { exports: exportsArr, imports, tags: tagsSorted };
}

export interface ChunkContextHeaderOptions {
  projectName: string;
  projectSummary?: string | null;
  relPath: string;
  fileSummary?: string | null;
  chunk_type: string;
  name: string | null;
  line_start: number;
  line_end: number;
  body: string;
}

/** PRD header format; `body` is raw chunk source (no prior header). */
export function buildChunkEmbedContent(opts: ChunkContextHeaderOptions): string {
  const lines: string[] = [];
  lines.push(
    opts.projectSummary?.trim()
      ? `// Project: ${opts.projectName} | ${opts.projectSummary.trim()}`
      : `// Project: ${opts.projectName}`
  );
  lines.push(
    opts.fileSummary?.trim()
      ? `// File: ${opts.relPath} | ${opts.fileSummary.trim()}`
      : `// File: ${opts.relPath}`
  );
  const chunkName = opts.name ?? "anonymous";
  lines.push(`// ${opts.chunk_type}: ${chunkName} | Lines: ${opts.line_start}-${opts.line_end}`);
  return `${lines.join("\n")}\n${opts.body}`;
}

function pushLineChunks(
  chunks: Chunk[],
  body: string,
  startLine: number,
  type: string,
  name: string | null
): void {
  const lines = body.split("\n");
  let current: string[] = [];
  let currentStart = startLine;

  const flush = () => {
    const text = current.join("\n").trim();
    if (!text) {
      current = [];
      return;
    }
    const tokens = countTokens(text);
    if (tokens >= config.chunkMinTokens) {
      chunks.push({
        chunk_type: type,
        name,
        content: text,
        line_start: currentStart,
        line_end: currentStart + current.length - 1,
        token_count: tokens
      });
    }
    current = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (current.length === 0) currentStart = startLine + i;
    const next = [...current, line];
    if (current.length > 0 && countTokens(next.join("\n")) > config.chunkMaxTokens) {
      flush();
      currentStart = startLine + i;
      current = [line];
    } else {
      current = next;
    }
  }
  flush();
}

export function chunkFile(absPath: string, relPath: string): ChunkerResult {
  const content = fs.readFileSync(absPath, "utf8");
  const language = languageFromPath(relPath);
  const chunks: Chunk[] = [];
  let metadata: ChunkerResult["metadata"] = { exports: [], imports: [], tags: [] };

  if (["ts", "tsx", "js", "jsx", "mts", "cts"].includes(language)) {
    try {
      const project = new Project({ useInMemoryFileSystem: true, skipAddingFilesFromTsConfig: true });
      const sourceFile = project.createSourceFile(relPath, content);
      metadata = collectTsMetadata(sourceFile, relPath);

      const pushNode = (
        node: { getStartLineNumber(): number; getEndLineNumber(): number; getText(): string },
        type: string,
        name: string | null
      ) => {
        const body = node.getText();
        const tokens = countTokens(body);
        if (tokens < config.chunkMinTokens) return;
        if (tokens > config.chunkMaxTokens * 3) {
          pushLineChunks(chunks, body, node.getStartLineNumber(), type, name);
          return;
        }
        chunks.push({
          chunk_type: type,
          name,
          content: body,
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
    const tags = new Set<string>();
    for (const seg of pathSegmentTags(relPath)) tags.add(seg);
    addPathPatternTags(relPath, tags);
    metadata = { exports: [], imports: [], tags: [...tags].sort() };

    const lines = content.split("\n");
    let blockStart = 1;
    let blockLines: string[] = [];

    const flushBlock = () => {
      const text = blockLines.join("\n").trim();
      if (!text) {
        blockLines = [];
        return;
      }
      const tokens = countTokens(text);
      if (tokens >= config.chunkMinTokens && tokens <= config.chunkMaxTokens * 3) {
        chunks.push({
          chunk_type: "text",
          name: null,
          content: text,
          line_start: blockStart,
          line_end: blockStart + blockLines.length - 1,
          token_count: tokens
        });
      } else if (tokens > config.chunkMaxTokens * 3) {
        pushLineChunks(chunks, text, blockStart, "text", null);
      }
      blockLines = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
      if (line.trim() === "") {
        flushBlock();
        continue;
      }
      if (blockLines.length === 0) blockStart = i + 1;
      blockLines.push(line);
    }
    flushBlock();
  }

  return { language, chunks, metadata };
}

export function buildDocumentResult(
  blocks: ParsedDocBlock[],
  relPath: string,
  semanticKind: "page" | "section" | "slide",
): ChunkerResult {
  const chunks: Chunk[] = [];
  const tags = new Set<string>();
  for (const seg of pathSegmentTags(relPath)) tags.add(seg);
  addPathPatternTags(relPath, tags);
  const metadata: ChunkerResult["metadata"] = { exports: [], imports: [], tags: [...tags].sort() };

  for (const block of blocks) {
    const body = block.content.trim();
    if (!body) continue;
    const name = block.name;
    const lineStart = block.line_start;
    const lineEnd = block.line_end;
    const tokens = countTokens(body);

    if (tokens >= config.chunkMinTokens && tokens <= config.chunkMaxTokens * 3) {
      chunks.push({
        chunk_type: semanticKind,
        name,
        content: body,
        line_start: lineStart,
        line_end: lineEnd,
        token_count: tokens,
      });
    } else if (tokens > config.chunkMaxTokens * 3) {
      pushLineChunks(chunks, body, lineStart, semanticKind, name);
    } else {
      chunks.push({
        chunk_type: semanticKind,
        name,
        content: body,
        line_start: lineStart,
        line_end: lineEnd,
        token_count: Math.max(1, tokens),
      });
    }
  }

  const language = languageFromPath(relPath);
  return { language, chunks, metadata };
}

export async function chunkFileAsync(absPath: string, relPath: string): Promise<ChunkerResult> {
  if (!isDocumentFilePath(relPath)) {
    return chunkFile(absPath, relPath);
  }

  const ext = path.extname(relPath).toLowerCase();
  if (ext === ".pdf") {
    const blocks = await parsePdf(absPath);
    return buildDocumentResult(blocks, relPath, "page");
  }
  if (ext === ".docx") {
    const blocks = await parseDocx(absPath);
    return buildDocumentResult(blocks, relPath, "section");
  }
  if (ext === ".pptx") {
    const blocks = await parsePptx(absPath);
    return buildDocumentResult(blocks, relPath, "slide");
  }

  return chunkFile(absPath, relPath);
}
