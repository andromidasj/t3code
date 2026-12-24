import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useProjects } from "~/state/entities";

import { artifactNews, artifactsInSpace, withDeskNames } from "./artifacts.logic";
import { useArtifactFolders } from "./artifactsData";
import { useArtifactsSeen } from "./artifactsSeen";
import { boardForSpace } from "./board.logic";
import { useBoardData } from "./boardData";
import { useSpaceScope } from "./useSpaceScope";

// A Space scopes the Board by its projects, so threads don't matter.
const NO_THREADS: readonly EnvironmentThreadShell[] = [];

/** The shown Space's artifacts, newest change first, as their page and its sidebar row follow them. */
export function useArtifacts() {
  const board = useBoardData(true);
  const projects = useProjects();
  const space = useSpaceScope(NO_THREADS);
  const { folders: read, pending } = useArtifactFolders(board);
  const folders = read.map((folder) => ({
    ...folder,
    artifacts: withDeskNames(folder.artifacts, board.data),
  }));
  const seen = useArtifactsSeen();
  const inSpace = boardForSpace(board.data, projects, space);
  const artifacts = artifactsInSpace(
    folders.flatMap((folder) => folder.artifacts),
    board.data,
    inSpace,
    space === null || space.isDefault,
  );
  return {
    board,
    folders,
    pending,
    seen,
    /** The Space's Board. */
    data: inSpace,
    artifacts,
    changed: artifacts.filter((artifact) => artifactNews(artifact, seen) !== null).length,
  };
}
