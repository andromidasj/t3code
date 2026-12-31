import { useProjects } from "~/state/entities";

import {
  artifactNews,
  artifactsInSpace,
  isArtifactInSpace,
  withDeskNames,
  type Artifact,
} from "./artifacts.logic";
import { useArtifactFolders } from "./artifactsData";
import { useArtifactsSeen } from "./artifactsSeen";
import { useSpaceListing, useSpaceScope } from "./useSpaceScope";

/** The shown Space's artifacts, newest change first, as their page and its sidebar row follow them. */
export function useArtifacts() {
  const projects = useProjects();
  const space = useSpaceScope();
  const read = useArtifactFolders();
  const folders = read.folders.map((folder) => ({
    ...folder,
    artifacts: withDeskNames(folder.artifacts, projects),
  }));
  const seen = useArtifactsSeen();
  const artifacts = artifactsInSpace(
    folders.flatMap((folder) => folder.artifacts),
    projects,
    space,
  );
  return {
    ...read,
    folders,
    seen,
    artifacts,
    changed: artifacts.filter((artifact) => artifactNews(artifact, seen) !== null).length,
  };
}

/** The Space to show for an artifact when only another one lists it, else null. */
export function useSpaceOfArtifact(artifact: Artifact | null): string | null {
  const projects = useProjects();
  return useSpaceListing(
    artifact === null ? null : (space) => isArtifactInSpace(artifact, projects, space),
  );
}
