import http from "node:http";
import { URL } from "node:url";

import { config } from "@/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";

import {
  installMcpToolHooks,
  readJsonBody,
  summarizeIncomingRpcMessage,
  truncateForLog
} from "@/utils/mcp-instrumentation";
import { logger } from "@/utils/logger";
import { registerAskTool } from "@/tools/ask";
import { registerGitTools } from "@/tools/git";
import { registerProjectTools } from "@/tools/projects";
import { registerReadTool } from "@/tools/read";
import { registerReindexTool } from "@/tools/reindex";
import { registerSearchTool } from "@/tools/search";
import { registerTreeTool } from "@/tools/tree";
import { createProjectSession, type ProjectSession } from "@/state/session";

installMcpToolHooks();

function logIncomingMcpBody(body: unknown, sessionId: string | null): void {
  if (Array.isArray(body)) {
    logger.info("mcp.rpc.batch", {
      sessionId,
      count: body.length,
      messages: body.map((m) => summarizeIncomingRpcMessage(m) ?? { note: "unparsed" })
    });
    return;
  }
  const summary = summarizeIncomingRpcMessage(body);
  if (summary) logger.info("mcp.rpc.in", { sessionId, ...summary });
  else logger.info("mcp.rpc.in", { sessionId, body: truncateForLog(body) });
}

export function createServer(projectSession: ProjectSession) {
  const server = new McpServer({
    name: "codebase-mcp",
    version: "1.0.0"
  });

  registerProjectTools(server, projectSession);
  registerAskTool(server, projectSession);
  registerTreeTool(server, projectSession);
  registerReadTool(server, projectSession);
  registerSearchTool(server, projectSession);
  registerReindexTool(server, projectSession);
  registerGitTools(server, projectSession);

  return server;
}

/**
 * MCP's SSE transport expects Node.js `IncomingMessage` / `ServerResponse`.
 * Elysia/Bun use Web `Request`/`Response`, so we serve SSE over `node:http` here.
 */
export async function startServer() {
  const transports = new Map<string, SSEServerTransport>();

  const httpServer = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? "127.0.0.1";
      const url = new URL(req.url ?? "/", `http://${host}`);

      if (req.method === "GET" && url.pathname === "/sse") {
        const projectSession = createProjectSession();
        const mcp = createServer(projectSession);
        const transport = new SSEServerTransport("/messages", res);
        transports.set(transport.sessionId, transport);
        logger.info("mcp.sse.session_open", { sessionId: transport.sessionId });
        transport.onclose = () => {
          logger.info("mcp.sse.session_close", { sessionId: transport.sessionId });
          transports.delete(transport.sessionId);
        };
        await mcp.connect(transport);
        return;
      }

      if (req.method === "POST" && url.pathname === "/messages") {
        const sessionId = url.searchParams.get("sessionId");
        if (!sessionId) {
          logger.warn("mcp.http.bad_request", { reason: "missing_sessionId", path: url.pathname });
          res.writeHead(400).end("Missing sessionId");
          return;
        }
        const transport = transports.get(sessionId);
        if (!transport) {
          logger.warn("mcp.http.session_not_found", { sessionId });
          res.writeHead(404).end("Session not found");
          return;
        }
        try {
          const parsedBody = await readJsonBody(req);
          if (parsedBody === undefined) {
            logger.warn("mcp.http.empty_body", { sessionId });
            res.writeHead(400).end("Empty body");
            return;
          }
          logIncomingMcpBody(parsedBody, sessionId);
          await transport.handlePostMessage(req, res, parsedBody);
        } catch (error) {
          logger.error("mcp.http.post_failed", {
            sessionId,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined
          });
          if (!res.headersSent) {
            res.writeHead(400).end(error instanceof Error ? error.message : String(error));
          }
        }
        return;
      }

      logger.warn("mcp.http.not_found", { method: req.method, path: url.pathname });
      res.writeHead(404).end("Not found");
    } catch (error) {
      logger.error("mcp.http.internal_error", {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined
      });
      if (!res.headersSent) {
        res.writeHead(500).end(String(error));
      }
    }
  });

  const port = config.port;
  httpServer.listen(port, () => {
    logger.info("HTTP listening", {
      url: `http://localhost:${port}`,
      sse: `http://localhost:${port}/sse`
    });
  });
}
