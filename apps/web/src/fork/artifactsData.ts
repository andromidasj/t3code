import { HTML_RENDER_ESCAPE_SCRIPT, injectHtmlRenderBootstrap } from "@t3tools/shared/htmlRender";
import { useEffect, useState, useSyncExternalStore } from "react";

import { randomUUID } from "~/lib/utils";

import {
  artifactsRoot,
  latestVersion,
  parseArtifactIndex,
  parseRestoreAnswer,
  restoreRequestPlace,
  type Artifact,
} from "./artifacts.logic";
import { onBoardRead, readLatestBoardSnapshot, type BoardDataSnapshot } from "./boardData";
import { withTimeout } from "./withTimeout";
import { parseBoardFile } from "./boardSource";

/** One machine's `.artifacts` folder as last read. */
export interface ArtifactFolder {
  readonly environmentId: string;
  readonly root: string;
  /** The last good read's; empty for a machine without an index. */
  readonly artifacts: ReadonlyArray<Artifact>;
  /** The last read failed. */
  readonly failed: boolean;
}

// By Board source, beside whose folder each one is.
let folders: ReadonlyMap<string, ArtifactFolder> = new Map();
const texts = new Map<string, string | null>();
const listeners = new Set<() => void>();
const reading = new Map<string, Promise<void>>();

const io = async (artifact: Pick<ArtifactFolder, "environmentId" | "root">) =>
  (await import("./readBoardFile")).boardSiblingIo(
    { environmentId: artifact.environmentId, folder: artifact.root },
    "artifacts",
  );

async function readIndex(source: string, place: { environmentId: string; root: string }) {
  const text = await withTimeout(
    io(place)
      .then((files) => files.read("index.json"))
      .catch(() => undefined),
    undefined,
  );
  const known = folders.get(source);
  // What didn't change keeps its objects and tells no one.
  if (known !== undefined && !known.failed && text !== undefined && texts.get(source) === text) {
    return;
  }
  const parsed =
    text === undefined
      ? "unreadable"
      : text === null
        ? []
        : parseArtifactIndex(text, place.environmentId, place.root);
  const failed = parsed === "unreadable";
  if (failed && known?.failed) return;
  if (!failed) texts.set(source, text ?? null);
  const artifacts = failed ? (known?.artifacts ?? []) : parsed;
  folders = new Map(folders).set(source, { ...place, artifacts, failed });
  for (const listener of listeners) listener();
}

/**
 * Reads the index beside each Board known now (`environmentId`'s alone when given). A read already
 * under way answers for this one, unless `fresh` needs one that starts now.
 */
export async function readArtifacts(environmentId?: string, fresh = false): Promise<void> {
  await Promise.all(
    readLatestBoardSnapshot().boards.map(async ({ source }) => {
      const file = parseBoardFile(source);
      if (file === null) return;
      if (environmentId !== undefined && file.environmentId !== environmentId) return;
      if (fresh) await reading.get(source);
      let read = reading.get(source);
      if (read === undefined) {
        read = readIndex(source, {
          environmentId: file.environmentId,
          root: artifactsRoot(file.folder),
        }).finally(() => reading.delete(source));
        reading.set(source, read);
      }
      await read;
    }),
  );
}

const someUnread = (
  boards: ReadonlyArray<{ readonly source: string }>,
  read: ReadonlyMap<string, ArtifactFolder>,
) => boards.some(({ source }) => parseBoardFile(source) !== null && !read.has(source));

// The sidebar's row and the page, which follow the Board's own reads.
let followers = 0;
let stopFollowing = () => {};

function follow(listener: () => void): () => void {
  listeners.add(listener);
  followers += 1;
  if (followers === 1) {
    stopFollowing = onBoardRead((environmentId) => void readArtifacts(environmentId));
    if (someUnread(readLatestBoardSnapshot().boards, folders)) void readArtifacts();
  }
  return () => {
    listeners.delete(listener);
    followers -= 1;
    if (followers === 0) stopFollowing();
  };
}

function listen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getFolders = () => folders;

/** Every index this session read, without reading any: for links in threads. */
export const useKnownArtifacts = () => useSyncExternalStore(listen, getFolders);

export interface ArtifactFolders {
  readonly folders: ReadonlyArray<ArtifactFolder>;
  /** A connected machine's Board or index hasn't been read yet. */
  readonly pending: boolean;
}

/** The indexes beside `board`'s Boards, read again each time the Board is. */
export function useArtifactFolders(
  board: Pick<BoardDataSnapshot, "boards" | "unanswered" | "lastFetchedAt" | "loading">,
): ArtifactFolders {
  const read = useSyncExternalStore(follow, getFolders);
  return {
    folders: board.boards.flatMap(({ source }) => read.get(source) ?? []),
    pending:
      board.unanswered.length > 0 ||
      (board.loading && board.lastFetchedAt === null) ||
      someUnread(board.boards, read),
  };
}

export function findArtifact(known: Iterable<ArtifactFolder>, key: string | null): Artifact | null {
  if (key === null) return null;
  for (const folder of known) {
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
      io({ environmentId, root })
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
  const files = await io(artifact);
  const desk = await io({ environmentId: artifact.environmentId, root: folder });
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
  const now = findArtifact(folders.values(), artifact.key);
  const latest = now === null ? 0 : latestVersion(now).n;
  return { state: "restored", latest: latest > latestVersion(artifact).n ? latest : null };
}
