import { matchDeskProjects, type BoardProjectInput } from "./board.logic";
import type { BoardDesk } from "./boardData";

export const hubKey = (project: Pick<BoardProjectInput, "environmentId" | "id">): string =>
  `${project.environmentId}:${project.id}`;

/**
 * Where new work in a Space starts: its desk's project when exactly one matches, else the one the
 * user picked here before, while it still exists. Null when neither says, and the user is asked:
 * nothing else about a project, such as its last use, makes it the hub.
 */
export function resolveHub<P extends BoardProjectInput>(
  projects: ReadonlyArray<P>,
  desks: ReadonlyArray<BoardDesk>,
  picked: string | undefined,
): { readonly project: P; readonly by: "desk" | "user" } | null {
  const matches = new Map(
    desks
      .flatMap((desk) => matchDeskProjects(desk, projects))
      .map((project) => [hubKey(project), project]),
  );
  const [only] = matches.values();
  if (only !== undefined && matches.size === 1) return { project: only, by: "desk" };
  const chosen = projects.find((project) => hubKey(project) === picked && !project.archivedAt);
  return chosen === undefined ? null : { project: chosen, by: "user" };
}

/** Another machine has a project of the same name, so the name alone doesn't say which. */
export const isTitleOnOtherMachine = (
  project: BoardProjectInput,
  projects: ReadonlyArray<BoardProjectInput>,
): boolean =>
  projects.some(
    (other) =>
      other.environmentId !== project.environmentId &&
      !other.archivedAt &&
      other.title.trim().toLowerCase() === project.title.trim().toLowerCase(),
  );
