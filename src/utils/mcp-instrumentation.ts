import type { IncomingMessage } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { logger } from "@/utils/logger";

const MAX_BODY_BYTES = 4 * 1024 * 1024;

function maxArgChars(): number {
  const n = Number(process.env.MCP_ARG_MAX_CHARS ?? 8000);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 500_000) : 8000;
}

function truncateString(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}… [truncated ${s.length - max} chars]`;
}

/** Deep-truncate strings for logs (limits payload size from huge file paths / queries). */
export function truncateForLog(value: unknown, depth = 0): unknown {
  const max = maxArgChars();
  if (depth > 12) return "[max depth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return truncateString(value, max);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) {
    const cap = 50;
    const arr = value.slice(0, cap).map((x) => truncateForLog(x, depth + 1));
    if (value.length > cap) arr.push(`… ${value.length - cap} more items`);
    return arr;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    let i = 0;
    for (const [k, v] of Object.entries(value)) {
      if (i++ >= 80) {
        out["…"] = `${Object.keys(value).length - 80} more keys`;
        break;
      }
      out[k] = truncateForLog(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export type McpLogLevel = "minimal" | "full";

export function mcpLogLevel(): McpLogLevel {
  const v = (process.env.MCP_LOG_LEVEL ?? "minimal").toLowerCase();
  return v === "full" ? "full" : "minimal";
}

/** Summarize JSON-RPC messages for logs (minimal vs full noise control). */
export function summarizeIncomingRpcMessage(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== "object") return null;
  const msg = body as Record<string, unknown>;
  const method = msg.method;
  const id = msg.id;
  const params = msg.params;

  if (typeof method !== "string") {
    return { kind: "rpc", id, note: "non-object or missing method" };
  }

  if (method === "tools/call" && params && typeof params === "object") {
    const p = params as Record<string, unknown>;
    const name = p.name;
    const toolName = typeof name === "string" ? name : String(name);
    const args = truncateForLog(p.arguments);
    if (mcpLogLevel() === "full") {
      return {
        kind: "tools/call",
        id,
        tool: toolName,
        arguments: args
      };
    }
    return {
      kind: "tools/call",
      id,
      tool: toolName,
      arguments: args,
      note: "handler logs repeat args after validation (see mcp.tool.invoke)"
    };
  }

  if (mcpLogLevel() === "full") {
    return {
      kind: "rpc",
      id,
      method,
      params: truncateForLog(params)
    };
  }

  return { kind: "rpc", id, method };
}

export function summarizeToolResult(result: unknown): Record<string, unknown> {
  if (!result || typeof result !== "object") return { shape: typeof result };
  const r = result as Record<string, unknown>;
  if (r.isError === true) {
    const content = r.content;
    let preview: string | undefined;
    if (Array.isArray(content) && content[0] && typeof content[0] === "object") {
      const first = content[0] as Record<string, unknown>;
      if (typeof first.text === "string") preview = truncateString(first.text, 600);
    }
    return { isError: true, messagePreview: preview };
  }
  const structured = r.structuredContent;
  if (structured !== undefined) {
    return { isError: false, hasStructuredContent: true };
  }
  const content = r.content;
  if (Array.isArray(content)) {
    const textParts = content
      .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
      .map((c) => (typeof c.text === "string" ? c.text : ""))
      .join("");
    return {
      isError: false,
      contentPreview: truncateString(textParts || "(non-text content)", 400)
    };
  }
  return { isError: false };
}

export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error(`Request body exceeds ${MAX_BODY_BYTES} bytes`);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return undefined;
  return JSON.parse(raw) as unknown;
}

let hooksInstalled = false;

/**
 * Wraps every `server.tool()` handler to log invocation, timing, handler exceptions,
 * and tool results flagged with `isError` (including SDK validation converted to tool errors).
 */
export function installMcpToolHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;

  const proto = McpServer.prototype as unknown as {
    tool: (name: string, ...rest: unknown[]) => unknown;
  };
  const original = proto.tool;

  proto.tool = function instrumentedTool(name: string, ...rest: unknown[]) {
    const last = rest[rest.length - 1];
    if (typeof last !== "function") {
      return original.call(this, name, ...rest);
    }

    const userHandler = last as (...args: unknown[]) => unknown;

    const wrapped = async (...handlerArgs: unknown[]) => {
      const args = handlerArgs[0];
      const start = performance.now();
      logger.info("mcp.tool.invoke", {
        tool: name,
        arguments: truncateForLog(args)
      });

      try {
        const result = await Promise.resolve(userHandler(...handlerArgs));
        const ms = Math.round(performance.now() - start);
        const summary = summarizeToolResult(result);
        if (summary.isError === true) {
          logger.warn("mcp.tool.failed", {
            tool: name,
            ms,
            ...summary
          });
        } else {
          logger.info("mcp.tool.ok", {
            tool: name,
            ms,
            ...summary
          });
        }
        return result;
      } catch (error) {
        const ms = Math.round(performance.now() - start);
        logger.error("mcp.tool.exception", {
          tool: name,
          ms,
          error: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined
        });
        throw error;
      }
    };

    return original.call(this, name, ...rest.slice(0, -1), wrapped);
  };
}
