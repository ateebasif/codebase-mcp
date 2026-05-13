import fs from "node:fs";
import { z } from "zod";

import { config } from "@/config";
import {
  getProjectByIdOrName,
  listProjects,
  removeProject as deleteProjectRecord,
  updateProjectGitMeta,
  upsertProject
} from "@/db/registry";
import { checkGitAvailability } from "@/git/detect";
import { indexProject } from "@/indexer/index";
import type { ProjectSession } from "@/state/session";

function slugify(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function registerProjectTools(server: any, session: ProjectSession) {
  server.tool(
    "register_project",
    {
      name: z.string().min(1),
      path: z.string().min(1),
      embed_provider: z.enum(["ollama", "openai", "gemini"]).optional().default("ollama")
    },
    async ({ name, path: sourcePath, embed_provider }: { name: string; path: string; embed_provider?: string }) => {
      const slug = slugify(name);
      fs.mkdirSync(config.dataDir, { recursive: true });
      await upsertProject({
        id: slug,
        name,
        source_path: sourcePath,
        embed_provider: embed_provider ?? "ollama",
        embed_model: config.embedModel,
        embed_dims: config.embedDims,
        git_available: false,
        git_repo_root: null
      });

      const project = await getProjectByIdOrName(slug);
      if (!project) throw new Error(`Failed to load project ${slug}`);
      const git = await checkGitAvailability(project.source_path);
      await updateProjectGitMeta(project.id, git.gitInstalled && git.isGitRepo && git.hasCommits, git.repoRoot);
      const refreshed = await getProjectByIdOrName(slug);
      if (!refreshed) throw new Error(`Failed to refresh project ${slug}`);
      await indexProject(refreshed, true);
      session.setActiveProject(slug);

      return {
        content: [{ type: "text", text: `Registered and indexed project "${name}" (${slug}).` }]
      };
    }
  );

  server.tool("list_projects", {}, async () => {
    const projects = await listProjects();
    return { content: [{ type: "text", text: JSON.stringify(projects, null, 2) }] };
  });

  server.tool("set_active_project", { name: z.string().min(1) }, async ({ name }: { name: string }) => {
    const project = await getProjectByIdOrName(name);
    if (!project) throw new Error(`Project not found: ${name}`);
    session.setActiveProject(project.id);
    return { content: [{ type: "text", text: `Active project set to ${project.name} (${project.id}).` }] };
  });

  server.tool(
    "remove_project",
    { name: z.string().min(1), delete_index: z.boolean().optional().default(true) },
    async ({ name }: { name: string; delete_index?: boolean }) => {
      const project = await getProjectByIdOrName(name);
      if (!project) throw new Error(`Project not found: ${name}`);
      await deleteProjectRecord(project.id);
      if (session.getActiveProject() === project.id) session.clear();
      return { content: [{ type: "text", text: `Removed project ${project.name}.` }] };
    }
  );
}
