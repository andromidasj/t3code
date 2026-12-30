import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";

export type DeskProjectInput = Pick<
  EnvironmentProject,
  "environmentId" | "id" | "title" | "workspaceRoot" | "archivedAt"
>;

export const trimSlash = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") : path);
const baseName = (path: string) => trimSlash(path).split("/").at(-1) ?? "";

/**
 * The projects that belong to a bot's desk, best evidence only: one of its own folders, then a
 * folder named after its slug, then a project titled after its name or slug.
 */
export function projectsOfDesk<P extends DeskProjectInput>(
  desk: {
    /** Its machine; without one, any machine's projects may match. */
    readonly environmentId?: string | null | undefined;
    readonly folders: ReadonlySet<string>;
    readonly slug: string;
    readonly name: string;
  },
  projects: ReadonlyArray<P>,
): ReadonlyArray<P> {
  const slug = desk.slug.toLowerCase();
  const name = desk.name.toLowerCase();
  const score = (project: P) => {
    const root = trimSlash(project.workspaceRoot);
    if (desk.folders.has(root)) return 3;
    if (baseName(root).toLowerCase() === slug) return 2;
    const title = project.title.trim().toLowerCase();
    return title === name || title === slug ? 1 : 0;
  };
  let best = 0;
  let matches: P[] = [];
  for (const project of projects) {
    if (project.archivedAt) continue;
    if (desk.environmentId && project.environmentId !== desk.environmentId) continue;
    const value = score(project);
    if (value === 0 || value < best) continue;
    if (value > best) {
      best = value;
      matches = [];
    }
    matches.push(project);
  }
  return matches;
}
