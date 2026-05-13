import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { getProjectByIdOrName } from "@/db/registry";
import type { ProjectSession } from "@/state/session";

export function registerReadTool(server: any, session: ProjectSession) {
  server.tool(
    "read_file",
    {
      path: z.string().min(1),
      project: z.string().optional(),
      line_start: z.number().int().optional(),
      line_end: z.number().int().optional()
    },
    async ({
      path: relPath,
      project,
      line_start,
      line_end
    }: {
      path: string;
      project?: string;
      line_start?: number;
      line_end?: number;
    }) => {
      const target = session.resolveProject(project);
      const record = await getProjectByIdOrName(target);
      if (!record) throw new Error(`Project not found: ${target}`);
      const absPath = path.join(record.source_path, relPath);
      const content = fs.readFileSync(absPath, "utf8");
      if (!line_start && !line_end) return { content: [{ type: "text", text: content }] };

      const lines = content.split("\n");
      const start = Math.max(1, line_start ?? 1);
      const end = Math.min(lines.length, line_end ?? lines.length);
      const range = lines.slice(start - 1, end).join("\n");
      return { content: [{ type: "text", text: range }] };
    }
  );
}
