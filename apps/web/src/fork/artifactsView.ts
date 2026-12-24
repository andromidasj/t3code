import type { useNavigate } from "@tanstack/react-router";

import { parseArtifactKey, type ArtifactLinkTarget, artifactKey } from "./artifactLinks";

export const ARTIFACTS_PATH = "/artifacts";

/** The Artifacts page's search: what it has open, or nothing for its list. */
export interface ArtifactsSearch {
  /** An artifact's key (artifactKey). */
  readonly artifact?: string | undefined;
  /** One of its versions; its latest without. */
  readonly version?: number | undefined;
}

export function artifactsSearchFromUrl(search: Record<string, unknown>): ArtifactsSearch {
  const { artifact, version } = search;
  if (typeof artifact !== "string" || parseArtifactKey(artifact) === null) return {};
  const n = typeof version === "string" ? Number(version) : version;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0
    ? { artifact, version: n }
    : { artifact };
}

/** The page's search a link opens. */
export const artifactLinkSearch = (target: ArtifactLinkTarget): ArtifactsSearch => ({
  artifact: artifactKey(target),
  ...(target.version === null ? {} : { version: target.version }),
});

export const openArtifactLink = (
  navigate: ReturnType<typeof useNavigate>,
  target: ArtifactLinkTarget,
) => navigate({ to: ARTIFACTS_PATH, search: artifactLinkSearch(target) });
