import { NoActiveProjectError } from "@/utils/errors";

let activeProject: string | null = null;

export const session = {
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
