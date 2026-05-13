import { z } from "zod";

import { getProjectByIdOrName, listFilePathsForProject } from "@/db/registry";
import type { ProjectSession } from "@/state/session";

function buildTree(paths: string[], depth: number): string {
  const root: Record<string, any> = {};
  for (const filePath of paths) {
    const parts = filePath.split("/").slice(0, depth);
    let node = root;
    for (const part of parts) {
      node[part] ||= {};
      node = node[part];
    }
  }

  const lines: string[] = [];
  const walk = (node: Record<string, any>, prefix: string) => {
    const keys = Object.keys(node).sort();
    keys.forEach((key, idx) => {
      const last = idx === keys.length - 1;
      lines.push(`${prefix}${last ? "└── " : "├── "}${key}`);
      walk(node[key], `${prefix}${last ? "    " : "│   "}`);
    });
  };
  walk(root, "");
  return lines.join("\n");
}

export function registerTreeTool(server: any, session: ProjectSession) {
  server.tool(
    "get_project_tree",
    { project: z.string().optional(), depth: z.number().int().min(1).max(10).optional().default(3) },
    async ({ project, depth }: { project?: string; depth?: number }) => {
      const target = session.resolveProject(project);
      const record = await getProjectByIdOrName(target);
      if (!record) throw new Error(`Project not found: ${target}`);
      const paths = await listFilePathsForProject(record.id);
      return { content: [{ type: "text", text: buildTree(paths, depth ?? 3) }] };
    }
  );
}
