import { z } from "zod";

import { getProjectByIdOrName } from "@/db/registry";
import { indexProject } from "@/indexer/index";
import type { ProjectSession } from "@/state/session";

export function registerReindexTool(server: any, session: ProjectSession) {
  server.tool(
    "reindex",
    { project: z.string().optional(), full: z.boolean().optional().default(false) },
    async ({ project, full }: { project?: string; full?: boolean }) => {
      const target = session.resolveProject(project);
      const record = await getProjectByIdOrName(target);
      if (!record) throw new Error(`Project not found: ${target}`);
      await indexProject(record, full ?? false);
      return { content: [{ type: "text", text: `Reindexed ${record.name} (${full ? "full" : "incremental"}).` }] };
    }
  );
}
