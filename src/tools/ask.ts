import { z } from "zod";

import { config } from "@/config";
import { retrieve } from "@/retriever/index";
import type { ProjectSession } from "@/state/session";

export function registerAskTool(server: any, session: ProjectSession) {
  server.tool(
    "ask_codebase",
    {
      query: z.string().min(1),
      project: z.string().optional(),
      top_k: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .default(config.topKDefault),
      language_filter: z.string().optional(),
      include_git: z.boolean().optional().default(false),
    },
    async ({
      query,
      project,
      top_k,
      language_filter,
      include_git,
    }: {
      query: string;
      project?: string;
      top_k?: number;
      language_filter?: string;
      include_git?: boolean;
    }) => {
      const target = session.resolveProject(project);
      const result = await retrieve(target, query, {
        topK: top_k,
        languageFilter: language_filter,
        includeGit: include_git,
      });
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );
}
