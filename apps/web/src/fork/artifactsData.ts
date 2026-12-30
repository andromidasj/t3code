import { HTML_RENDER_ESCAPE_SCRIPT, injectHtmlRenderBootstrap } from "@t3tools/shared/htmlRender";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import { useEffect, useState, useSyncExternalStore } from "react";

import { randomUUID } from "~/lib/utils";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { useEnvironmentsWithScope } from "~/state/session";

import {
  artifactsRoot,
  latestVersion,
  parseArtifactIndex,
  parseRestoreAnswer,
  restoreRequestPlace,
  type Artifact,
} from "./artifacts.logic";
import { withTimeout } from "./withTimeout";

/** One of a machine's `.artifacts` folders as last read. */
export interface ArtifactFolder {
  readonly environmentId: string;
  readonly root: string;
  /** The last good read's; empty for a folder without an index. */
  readonly artifacts: ReadonlyArray<Artifact>;
  /** The last read failed. */
  readonly failed: boolean;
}

/** What a machine last said of its folders; an earlier answer's while it can't be asked. */
interface ArtifactMachine {
  readonly roots: ReadonlyArray<string>;
  readonly failed: boolean;
}

const REFRESH_INTERVAL_MS = 30_000;
const FIRST_READ_DELAY_MS = 300;
const FOCUS_MIN_GAP_MS = 5_000;

const folderKey = ({ environmentId, root }: Pick<ArtifactFolder, "environmentId" | "root">) =>
  `${environmentId}${root}`;

let known: {
  /** By folderKey. */
  readonly folders: ReadonlyMap<string, ArtifactFolder>;
  /** By environment; one that hasn't answered yet is missing. */
  readonly machines: ReadonlyMap<string, ArtifactMachine>;
  /** A read the user asked for is under way. */
  readonly refreshing: boolean;
} = { folders: new Map(), machines: new Map(), refreshing: false };
const texts = new Map<string, string | null>();
const listeners = new Set<() => void>();

function publish(patch: Partial<typeof known>): void {
  known = { ...known, ...patch };
  for (const listener of listeners) listener();
}

function listen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const machineFiles = async (place: Pick<ArtifactFolder, "environmentId" | "root">) =>
  (await import("./machineFiles")).machineFolder(place.environmentId, place.root, "artifacts");

async function readIndex(place: { readonly environmentId: string; readonly root: string }) {
  const key = folderKey(place);
  const text = await withTimeout(
    machineFiles(place)
      .then((files) => files.read("index.json"))
      .catch(() => undefined),
    undefined,
  );
  const before = known.folders.get(key);
  // What didn't change keeps its objects and tells no one.
  if (before !== undefined && !before.failed && text !== undefined && texts.get(key) === text) {
    return;
  }
  const parsed =
    text === undefined
      ? "unreadable"
      : text === null
        ? []
        : parseArtifactIndex(text, place.environmentId, place.root);
  const failed = parsed === "unreadable";
  if (failed && before?.failed) return;
  if (!failed) texts.set(key, text ?? null);
  const artifacts = failed ? (before?.artifacts ?? []) : parsed;
  publish({ folders: new Map(known.folders).set(key, { ...place, artifacts, failed }) });
}

async function readMachine(environmentId: string): Promise<void> {
  const declared = await withTimeout(
    import("./machineFiles")
      .then((files) => files.readDeskFolders(environmentId))
      .catch(() => null),
    null,
  );
  const before = known.machines.get(environmentId);
  const failed = declared === null || declared === "unreadable";
  const roots = failed ? (before?.roots ?? []) : [...new Set(declared.map(artifactsRoot))];
  await Promise.all(roots.map((root) => readIndex({ environmentId, root })));
  if (before?.failed === failed && before.roots.join("\n") === roots.join("\n")) return;
  publish({ machines: new Map(known.machines).set(environmentId, { roots, failed }) });
}

// The machines each follower lists: the sidebar's row and the page.
const followers = new Set<ReadonlyArray<string>>();
const reading = new Map<string, Promise<void>>();
let lastReadAt = 0;

const followed = () => new Set([...followers].flat());

/**
 * Reads the followed machines' artifacts (`environmentId`'s alone when given). A read already
 * under way answers for this one, unless `fresh` needs one that starts now.
 */
export async function readArtifacts(environmentId?: string, fresh = false): Promise<void> {
  const ids = [...followed()].filter((id) => environmentId === undefined || id === environmentId);
  if (environmentId === undefined) lastReadAt = Date.now();
  await Promise.all(
    ids.map(async (id) => {
      if (fresh) await reading.get(id);
      let read = reading.get(id);
      if (read === undefined) {
        read = readMachine(id).finally(() => reading.delete(id));
        reading.set(id, read);
      }
      await read;
    }),
  );
}

/** Reads every followed machine because the user asked, which `refreshing` shows. */
export async function refreshArtifacts(): Promise<void> {
  if (known.refreshing) return;
  publish({ refreshing: true });
  await readArtifacts();
  publish({ refreshing: false });
}

const readWhenDue = () => {
  if (document.visibilityState === "hidden") return;
  const unread = [...followed()].some((id) => !known.machines.has(id));
  if (unread || Date.now() - lastReadAt >= FOCUS_MIN_GAP_MS) void readArtifacts();
};
const readInTurn = () => {
  if (document.visibilityState !== "hidden") void readArtifacts();
};
let firstRead: ReturnType<typeof setTimeout> | undefined;
let interval: ReturnType<typeof setInterval> | undefined;

/** Keeps `environmentIds` read while the window shows, until the returned stop. */
function followMachines(environmentIds: ReadonlyArray<string>): () => void {
  if (followers.size === 0) {
    interval = setInterval(readInTurn, REFRESH_INTERVAL_MS);
    window.addEventListener("focus", readWhenDue);
    document.addEventListener("visibilitychange", readWhenDue);
  }
  followers.add(environmentIds);
  clearTimeout(firstRead);
  firstRead = setTimeout(readWhenDue, FIRST_READ_DELAY_MS);
  return () => {
    followers.delete(environmentIds);
    if (followers.size > 0) return;
    clearTimeout(firstRead);
    clearInterval(interval);
    window.removeEventListener("focus", readWhenDue);
    document.removeEventListener("visibilitychange", readWhenDue);
  };
}

const getKnown = () => known;
const getFolders = () => known.folders;

/** Every index this session read, without reading any: for links in threads. */
export const useKnownArtifacts = () => useSyncExternalStore(listen, getFolders);

export interface ArtifactFolders {
  readonly folders: ReadonlyArray<ArtifactFolder>;
  /** A connected machine hasn't answered yet. */
  readonly pending: boolean;
  /** The machines whose last read failed. */
  readonly failed: ReadonlyArray<string>;
  readonly refreshing: boolean;
}

/** The artifacts of every connected machine whose files this device may read. */
export function useArtifactFolders(): ArtifactFolders {
  const { environments } = useEnvironments();
  const connected = useConnectedEnvironmentIds();
  const live = environments.filter(({ environmentId }) => connected.includes(environmentId));
  const readable = useEnvironmentsWithScope(live, AuthFilesystemReadScope);
  const ids: ReadonlyArray<string> = live
    .map(({ environmentId }) => environmentId)
    .filter((id) => readable.has(id));
  const key = ids.join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the machines' files while something shows them
  useEffect(() => followMachines(key === "" ? [] : key.split("\n")), [key]);
  const { folders, machines, refreshing } = useSyncExternalStore(listen, getKnown);
  const shown = ids.map((environmentId) => {
    const machine = machines.get(environmentId);
    const read = (machine?.roots ?? []).flatMap(
      (root) => folders.get(folderKey({ environmentId, root })) ?? [],
    );
    return {
      environmentId,
      folders: read,
      unread: machine === undefined,
      failed: machine?.failed === true || read.some((folder) => folder.failed),
    };
  });
  return {
    folders: shown.flatMap((machine) => machine.folders),
    pending: shown.some((machine) => machine.unread),
    failed: shown.filter((machine) => machine.failed).map((machine) => machine.environmentId),
    refreshing,
  };
}

export function findArtifact(
  folders: Iterable<ArtifactFolder>,
  key: string | null,
): Artifact | null {
  if (key === null) return null;
  for (const folder of folders) {
    const found = folder.artifacts.find((artifact) => artifact.key === key);
    if (found !== undefined) return found;
  }
  return null;
}

// The app's frame gives the page an opaque origin. Opened any other way, as by the browser's own
// "open frame in new tab", a blob address has the app's origin: the page stops before it starts.
const SANDBOX_ONLY =
  '<script>if(self.origin!=="null"){window.stop();location.replace("about:blank")}</script>';

/** A version's HTML as the app's isolated frame shows it: in the app's theme, and only there. */
function artifactPageHtml(html: string): string {
  const page = injectHtmlRenderBootstrap(html);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(page)?.[0] ?? "";
  return `${doctype || "<!doctype html>"}${SANDBOX_ONLY}${HTML_RENDER_ESCAPE_SCRIPT}${page.slice(doctype.length)}`;
}

// Version files never change, so one read stays good; a few, for stepping between versions.
const KEPT_VERSIONS = 12;
const versionContents = new Map<string, { readonly content: string; readonly drop: () => void }>();

/** A version as it shows: a document's text, or the address of an HTML page's copy here. */
async function readVersion(
  { environmentId, root, kind }: Pick<Artifact, "environmentId" | "root" | "kind">,
  path: string,
): Promise<string | null> {
  const key = `${environmentId}${root}/${path}`;
  let version = versionContents.get(key);
  if (version === undefined) {
    const text = await withTimeout(
      machineFiles({ environmentId, root })
        .then((files) => files.read(path))
        .catch(() => null),
      null,
    );
    if (text === null) return null;
    version = versionContents.get(key);
    if (version === undefined && kind === "html") {
      const url = URL.createObjectURL(new Blob([artifactPageHtml(text)], { type: "text/html" }));
      version = { content: url, drop: () => URL.revokeObjectURL(url) };
    }
    version ??= { content: text, drop: () => {} };
  }
  versionContents.delete(key);
  versionContents.set(key, version);
  if (versionContents.size > KEPT_VERSIONS) {
    const [oldest, { drop }] = versionContents.entries().next().value!;
    versionContents.delete(oldest);
    drop();
  }
  return version.content;
}

export type VersionContent =
  | { readonly state: "loading" }
  | { readonly state: "failed" }
  | { readonly state: "read"; readonly content: string };

const asContent = (read: string | null): VersionContent =>
  read === null ? { state: "failed" } : { state: "read", content: read };

/** A version's content, read as it opens. Keyed by version by its caller. */
export function useVersionContent(artifact: Artifact, path: string) {
  const [content, setContent] = useState<VersionContent>({ state: "loading" });
  const { environmentId, root, kind } = artifact;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the version's file from its machine
  useEffect(() => {
    let shown = true;
    void readVersion({ environmentId, root, kind }, path).then((read) => {
      if (shown) setContent(asContent(read));
    });
    return () => {
      shown = false;
    };
  }, [environmentId, root, kind, path]);
  return {
    content,
    retry: () => {
      setContent({ state: "loading" });
      void readVersion(artifact, path).then((read) => setContent(asContent(read)));
    },
  };
}

const RESTORE_ANSWER_MS = 20_000;
const RESTORE_CHECK_MS = 500;

export type RestoreOutcome =
  /** `latest` is the version it came back as, or null while the index has yet to say. */
  | { readonly state: "restored"; readonly latest: number | null }
  | { readonly state: "failed"; readonly summary: string }
  | { readonly state: "unanswered" }
  | { readonly state: "unsent" };

/**
 * Asks an artifact's machine to put version `n` back as a new one, and waits for its answer: a
 * request file in its desk's folder, answered beside the index under the same name.
 */
export async function restoreVersion(artifact: Artifact, n: number): Promise<RestoreOutcome> {
  const name = `${randomUUID()}.json`;
  const { folder, path } = restoreRequestPlace(artifact, name);
  const files = await machineFiles(artifact);
  const desk = await machineFiles({ environmentId: artifact.environmentId, root: folder });
  const sent = await withTimeout<"sent" | "unsent" | "unanswered">(
    desk.write(path, JSON.stringify({ id: artifact.id, restore: n })).then(
      () => "sent",
      () => "unsent",
    ),
    "unanswered",
  );
  if (sent !== "sent") return { state: sent };
  let waiting = true;
  const answered = async () => {
    while (waiting) {
      await new Promise((resolve) => setTimeout(resolve, RESTORE_CHECK_MS));
      const text = await files.read(`results/${name}`).catch(() => null);
      const answer = text === null ? null : parseRestoreAnswer(text);
      if (answer !== null) return answer;
    }
    return null;
  };
  const answer = await withTimeout(answered(), null, RESTORE_ANSWER_MS);
  waiting = false;
  if (answer === null) return { state: "unanswered" };
  if (!answer.ok) return { state: "failed", summary: answer.summary };
  await readArtifacts(artifact.environmentId, true);
  const now = findArtifact(known.folders.values(), artifact.key);
  const latest = now === null ? 0 : latestVersion(now).n;
  return { state: "restored", latest: latest > latestVersion(artifact).n ? latest : null };
}
