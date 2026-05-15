import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { getProjectByIdOrName, listFilePathsForProject, searchIndexedProjectRegex } from "@/db/registry";
import { isNotionProject } from "@/indexer/notion/project";
import type { ProjectSession } from "@/state/session";

export function registerSearchTool(server: any, session: ProjectSession) {
  server.tool(
    "search_files",
    {
      pattern: z.string().min(1),
      project: z.string().optional(),
      file_glob: z.string().optional(),
      max_results: z.number().int().optional().default(20)
    },
    async ({
      pattern,
      project,
      file_glob,
      max_results
    }: {
      pattern: string;
      project?: string;
      file_glob?: string;
      max_results?: number;
    }) => {
      const target = session.resolveProject(project);
      const record = await getProjectByIdOrName(target);
      if (!record) throw new Error(`Project not found: ${target}`);

      if (isNotionProject(record)) {
        const regex = new RegExp(pattern, "i");
        const out = await searchIndexedProjectRegex(record.id, regex, {
          maxResults: max_results ?? 20,
          pathSubstring: file_glob,
        });
        return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
      }

      const paths = await listFilePathsForProject(record.id);
      const regex = new RegExp(pattern, "i");
      const out: Array<{ path: string; matches: string[] }> = [];

      for (const rel of paths) {
        if (file_glob && !rel.includes(file_glob.replaceAll("*", ""))) continue;
        const abs = path.join(record.source_path, rel);
        const text = fs.readFileSync(abs, "utf8");
        const lines = text.split("\n").filter((line) => regex.test(line)).slice(0, 3);
        if (lines.length > 0) out.push({ path: rel, matches: lines });
        if (out.length >= (max_results ?? 20)) break;
      }
      return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
    }
  );
}
