import { artifactKey, type ArtifactRef } from "./artifactLinks";
import type { BoardData, BoardDesk } from "./boardData";
import { deskSourceSlug } from "./boardDiscovery";

export type ArtifactKind = "html" | "md" | "image";

export interface ArtifactVersion {
  readonly n: number;
  readonly at: string;
  /** What changed in it. */
  readonly summary: string;
  /** Its file, relative to the machine's `.artifacts` folder. */
  readonly path: string;
}

/** A mockup, plan or report a bot made, as its machine's `.artifacts/index.json` lists it. */
export interface Artifact extends ArtifactRef {
  /** artifactKey: the same on every client. */
  readonly key: string;
  /** `<desk>/<slug>`, its name in the index and in a restore request. */
  readonly id: string;
  /** Its machine's `.artifacts` folder. */
  readonly root: string;
  /** The index's own word for its desk; withDeskNames puts the Board's in its place. */
  readonly deskName: string;
  readonly title: string;
  readonly kind: ArtifactKind;
  /** Its thread's `t3-thread://` link. */
  readonly thread: string | null;
  readonly updatedAt: string;
  /** Its file has edits after its last version. */
  readonly unsaved: boolean;
  /** Newest first, never empty. */
  readonly versions: ReadonlyArray<ArtifactVersion>;
}

/** The `.artifacts` folder beside a Board's. */
export const artifactsRoot = (boardFolder: string) =>
  `${boardFolder.slice(0, boardFolder.lastIndexOf("/"))}/.artifacts`;

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isDate = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

// The server reads `~/…` and `C:/…` in place, wherever they are meant to be relative to, and trims
// what it reads, so ".. " is "..". Half a surrogate pair can't be written in a link.
const isSegment = (part: string) =>
  /^(?!~)[^/\\:\p{Cc}\p{Cs}]+$/u.test(part) &&
  part === part.trim() &&
  part !== "." &&
  part !== "..";

/** Whether an index's `path` stays in its artifact's own folder: the client reads nothing else. */
const isVersionPath = (path: unknown, id: string): path is string =>
  typeof path === "string" && path.startsWith(`${id}/`) && path.split("/").every(isSegment);

function parseVersion(value: unknown, id: string): ArtifactVersion | null {
  if (!isRecord(value)) return null;
  const { n, at, summary, path } = value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) return null;
  if (!isDate(at) || typeof summary !== "string" || !isVersionPath(path, id)) return null;
  return { n, at, summary: summary.trim(), path };
}

function parseArtifact(value: unknown, environmentId: string, root: string): Artifact | null {
  if (!isRecord(value)) return null;
  const { id, desk, title, kind, thread, updatedAt, unsaved, versions } = value;
  if (typeof id !== "string" || !isText(title) || !isText(desk) || !isDate(updatedAt)) return null;
  const parts = id.split("/");
  if (parts.length !== 2 || !parts.every(isSegment)) return null;
  if (kind !== "html" && kind !== "md" && kind !== "image") return null;
  if (thread !== null && typeof thread !== "string") return null;
  if (typeof unsaved !== "boolean" || !Array.isArray(versions)) return null;
  const read = new Map<number, ArtifactVersion>();
  for (const entry of versions) {
    const version = parseVersion(entry, id);
    if (version !== null && !read.has(version.n)) read.set(version.n, version);
  }
  if (read.size === 0) return null;
  const ref = { environmentId, deskSlug: parts[0]!, slug: parts[1]! };
  return {
    ...ref,
    key: artifactKey(ref),
    id,
    root,
    deskName: desk.trim(),
    title: title.trim(),
    kind,
    thread,
    updatedAt,
    unsaved,
    versions: [...read.values()].sort((a, b) => b.n - a.n),
  };
}

/** An index's artifacts without the ones it doesn't write whole, or "unreadable". */
export function parseArtifactIndex(
  text: string,
  environmentId: string,
  root: string,
): ReadonlyArray<Artifact> | "unreadable" {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "unreadable";
  }
  if (!isRecord(value) || !Array.isArray(value.artifacts)) return "unreadable";
  const artifacts = new Map<string, Artifact>();
  for (const entry of value.artifacts) {
    const artifact = parseArtifact(entry, environmentId, root);
    if (artifact !== null && !artifacts.has(artifact.key)) artifacts.set(artifact.key, artifact);
  }
  return [...artifacts.values()];
}

/**
 * Where a restore request goes: the artifact's own desk folder, beside `.artifacts`. The server
 * writes only inside a project, and a machine's projects can be its desks rather than their parent.
 */
export const restoreRequestPlace = (
  artifact: Pick<Artifact, "root" | "deskSlug">,
  name: string,
) => ({
  folder: `${artifact.root.slice(0, artifact.root.lastIndexOf("/"))}/${artifact.deskSlug}`,
  path: `.artifact-requests/${name}`,
});

export const latestVersion = (artifact: Artifact): ArtifactVersion => artifact.versions[0]!;

/** What a restore request's answer says, or null for a file that isn't one. */
export function parseRestoreAnswer(
  text: string,
): { readonly ok: boolean; readonly summary: string } | null {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) && typeof value.ok === "boolean"
      ? { ok: value.ok, summary: typeof value.summary === "string" ? value.summary.trim() : "" }
      : null;
  } catch {
    return null;
  }
}

/** The latest version of each artifact this client has seen, by its machine's folder then id. */
export type ArtifactsSeen = Readonly<Record<string, Readonly<Record<string, number>>>>;

const seenFolder = (artifact: Pick<Artifact, "environmentId" | "root">) =>
  `${artifact.environmentId}${artifact.root}`;

/**
 * What an artifact has the user hasn't seen here: "new" for one never opened, else how many
 * versions came since; null for nothing, as for any machine this client hasn't listed yet.
 */
export function artifactNews(artifact: Artifact, seen: ArtifactsSeen): "new" | number | null {
  const folder = seen[seenFolder(artifact)];
  if (folder === undefined) return null;
  const last = folder[artifact.id];
  if (last === undefined) return "new";
  const count = artifact.versions.filter((version) => version.n > last).length;
  return count === 0 ? null : count;
}

/** `seen` with every artifact of the folders it doesn't know yet counted as seen. */
export function seenAtFirst(
  seen: ArtifactsSeen,
  folders: ReadonlyArray<{
    readonly environmentId: string;
    readonly root: string;
    readonly artifacts: ReadonlyArray<Artifact>;
  }>,
): ArtifactsSeen {
  const unknown = folders.filter((folder) => seen[seenFolder(folder)] === undefined);
  if (unknown.length === 0) return seen;
  return {
    ...seen,
    ...Object.fromEntries(
      unknown.map((folder) => [
        seenFolder(folder),
        Object.fromEntries(
          folder.artifacts.map((artifact) => [artifact.id, latestVersion(artifact).n]),
        ),
      ]),
    ),
  };
}

/** `seen` with an artifact seen up to version `n`. A folder it doesn't know is seenAtFirst's. */
export function seenThrough(seen: ArtifactsSeen, artifact: Artifact, n: number): ArtifactsSeen {
  const key = seenFolder(artifact);
  const folder = seen[key];
  if (folder === undefined) return seen;
  const last = folder[artifact.id] ?? 0;
  return last >= n ? seen : { ...seen, [key]: { ...folder, [artifact.id]: n } };
}

/** The merged Board's desk that made an artifact, or null when the Board has none. */
export const artifactDesk = (artifact: Artifact, data: BoardData | null): BoardDesk | null =>
  data?.desks.find(
    (desk) =>
      desk.environmentId === artifact.environmentId && deskSourceSlug(desk) === artifact.deskSlug,
  ) ?? null;

/** `artifacts` under the names the Board gives their desks. One without a desk keeps its index's. */
export const withDeskNames = (
  artifacts: ReadonlyArray<Artifact>,
  data: BoardData | null,
): ReadonlyArray<Artifact> =>
  artifacts.map((artifact) => {
    const name = artifactDesk(artifact, data)?.name.trim() ?? "";
    return name === "" ? artifact : { ...artifact, deskName: name };
  });

/**
 * The artifacts of a Space's desks, newest change first. One whose desk the Board doesn't have goes
 * where such a desk's asks would, in the default Space.
 */
export function artifactsInSpace(
  artifacts: ReadonlyArray<Artifact>,
  data: BoardData | null,
  inSpace: BoardData | null,
  isDefault: boolean,
): ReadonlyArray<Artifact> {
  return artifacts
    .filter(
      (artifact) =>
        artifactDesk(artifact, inSpace) !== null ||
        (isDefault && artifactDesk(artifact, data) === null),
    )
    .toSorted(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.title.localeCompare(b.title),
    );
}

/** The artifacts whose title, last change or desk holds the query, any case, as searchInbox. */
export function searchArtifacts(
  artifacts: ReadonlyArray<Artifact>,
  query: string,
): ReadonlyArray<Artifact> {
  const needle = query.trim().toLowerCase();
  if (needle === "") return artifacts;
  return artifacts.filter((artifact) =>
    [artifact.title, latestVersion(artifact).summary, artifact.deskName].some((text) =>
      text.toLowerCase().includes(needle),
    ),
  );
}
