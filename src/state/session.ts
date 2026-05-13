import { NoActiveProjectError } from "@/utils/errors";

export interface ProjectSession {
  getActiveProject(): string | null;
  setActiveProject(slug: string): void;
  clear(): void;
  resolveProject(explicitProject?: string): string;
}

export function createProjectSession(): ProjectSession {
  let activeProject: string | null = null;

  return {
    getActiveProject: () => activeProject,
    setActiveProject: (slug: string) => {
      activeProject = slug;
    },
    clear: () => {
      activeProject = null;
    },
    resolveProject: (explicitProject?: string): string => {
      const slug = explicitProject ?? activeProject;
      if (!slug) {
        throw new NoActiveProjectError(
          "No active project set. Use set_active_project or pass a project name."
        );
      }
      return slug;
    }
  };
}
