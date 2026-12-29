import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import {
  assistantCitationLabel,
  collectAssistantCitations,
} from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";

import {
  findDeskThreadRef,
  matchDeskProjects,
  parseBoardThreadHref,
  type BoardProjectInput,
  type BoardThreadInput,
  type BoardThreadRef,
} from "./board.logic";
import type { BoardDesk, BoardItem, BoardItemOption } from "./boardData";

/** What a `do` item with no options of its own offers (bot-desk BOARD.md). */
const DO_ITEM_OPTIONS: ReadonlyArray<BoardItemOption> = ["Done", "Snooze", "Can't"].map(
  (label) => ({ label, recommended: false }),
);

export function boardItemAnswers(
  item: Pick<BoardItem, "type" | "options">,
): ReadonlyArray<BoardItemOption> {
  if (item.options.length > 0) return item.options;
  return item.type === "do" ? DO_ITEM_OPTIONS : [];
}

/** The reply a desk's thread acts on: `Board <id>: <option or text>`. */
export const boardAnswerMessage = (itemId: string, answer: string) =>
  `Board ${itemId}: ${answer.trim()}`;

/** What an answer that is only attachments says, so it still names the item. */
export const ATTACHED_ANSWER = "(see attached)";

/**
 * An answer as text to read, not the links it went out as: each quote in it as “its words” (its
 * comment), each image as [image], and any other attachment, file or thread by its name.
 */
export function readableBoardAnswer(sent: string): string {
  const answer = composerFileLinksToPlainText(
    replaceComposerContextReferences(sent, (reference) =>
      reference.kind === "image" ? "[image]" : reference.label,
    ),
  );
  let text = "";
  let cursor = 0;
  for (const { citation, start, end } of collectAssistantCitations(answer)) {
    const { comment, ...quote } = citation;
    text += `${answer.slice(cursor, start)}“${assistantCitationLabel(quote).trim()}”`;
    if (comment !== undefined) text += ` (${comment.replace(/\s+/g, " ")})`;
    cursor = end;
  }
  return (text + answer.slice(cursor)).trim();
}

/** Longer than any line is wide, so the rest of a long message stays out of the page. */
const PREVIEW_CHARS = 200;

/** A sent message as one line of text, for a line that truncates it. */
export const boardAnswerPreview = (sent: string) =>
  Array.from(readableBoardAnswer(sent).replace(/\s+/g, " ")).slice(0, PREVIEW_CHARS).join("");

// The last resort for an item whose desk names no thread and matches no project here (Josh's
// chief of staff desk).
const BOARD_FALLBACK_PROJECT = "Drommy";
export const BOARD_FALLBACK_ENVIRONMENT = "bots";

/** Where an answer goes: a thread that exists, or a new thread in a project. */
export type BoardAnswerDestination =
  | { readonly kind: "thread"; readonly environmentId: string; readonly threadId: string }
  | {
      readonly kind: "new";
      readonly environmentId: string;
      readonly projectId: string;
      readonly projectTitle: string;
    };

export type BoardAnswerTarget =
  | BoardAnswerDestination
  /** The item's `thread` isn't a thread link, so the answer has nowhere safe to go. */
  | { readonly kind: "bad-link" }
  | { readonly kind: "none" };

export const boardDestinationKey = (destination: BoardAnswerDestination) =>
  destination.kind === "thread"
    ? `thread:${destination.environmentId}/${destination.threadId}`
    : `new:${destination.environmentId}/${destination.projectId}`;

// Links percent-encode ids such as `mcp:…`; the thread's own id never holds a `%`.
function decodedId(id: string): string {
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

export type BoardLinkRef = { readonly environmentId: string; readonly threadId: string };

/** Whether this client holds the thread, so a link's id as written can name it. */
export type HeldThread = (ref: BoardLinkRef) => boolean;

/** The threads among `threads`, built on first ask. */
export function heldAmong(
  threads: ReadonlyArray<{ readonly environmentId: string; readonly id: string }>,
): HeldThread {
  let keys: ReadonlySet<string> | null = null;
  return (ref) => {
    keys ??= new Set(threads.map((thread) => `${thread.environmentId}\u0000${thread.id}`));
    return keys.has(`${ref.environmentId}\u0000${ref.threadId}`);
  };
}

/**
 * A `t3-thread://` (or desktop `t3code://threads/`) link's thread, or null: its id as written
 * when `held` has that thread, else decoded, in threadLinkCandidates' order.
 */
export function boardThreadLinkRef(href: string | null, held?: HeldThread): BoardLinkRef | null {
  const ref = href === null ? null : parseBoardThreadHref(href.trim());
  if (ref === null) return null;
  const threadId = decodedId(ref.threadId);
  // An id's schema throws on one it can't be.
  if (![ref.environmentId, threadId].every((id) => id !== "" && id === id.trim())) return null;
  return threadId === ref.threadId || held?.(ref) === true
    ? ref
    : { environmentId: ref.environmentId, threadId };
}

/** The ids a link's thread can have: as written, then decoded. */
export const boardLinkThreadIds = (writtenId: string): ReadonlyArray<string> => [
  ...new Set([writtenId, decodedId(writtenId)]),
];

/**
 * The id of the thread a ref names, as written or decoded: null once no such thread is left,
 * undefined while this client can't tell.
 */
export type FindBoardThread = (ref: BoardLinkRef) => string | null | undefined;

/** A link's thread as the link writes it, or null for no thread link. */
export const writtenThreadRef = (href: string | null): BoardLinkRef | null =>
  boardThreadLinkRef(href, () => true);

/**
 * A `t3-thread://` (or desktop `t3code://threads/`) link as a destination: null for no thread
 * link, "gone" once its thread is.
 */
export function threadLinkDestination(
  href: string | null,
  findThread?: FindBoardThread,
): BoardAnswerDestination | "gone" | null {
  const written = writtenThreadRef(href);
  if (written === null) return null;
  const threadId = findThread?.(written);
  if (threadId === null) return "gone";
  return {
    kind: "thread",
    environmentId: written.environmentId,
    threadId: threadId ?? decodedId(written.threadId),
  };
}

const presentDestination = (destination: BoardAnswerDestination | "gone" | null) =>
  destination === "gone" ? null : destination;

/** A pick for an item's answers, or null once its thread is gone. */
function presentPick(
  pick: BoardAnswerDestination | null,
  findThread: FindBoardThread | undefined,
): BoardAnswerDestination | null {
  if (pick?.kind !== "thread") return pick;
  const threadId = findThread?.(pick);
  if (threadId === null) return null;
  return threadId === undefined || threadId === pick.threadId ? pick : { ...pick, threadId };
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.toLowerCase();

interface RoutingProject {
  readonly environmentId: string;
  readonly id: string;
  readonly title: string;
  readonly archivedAt?: string | null | undefined;
}

/**
 * A new thread in the Drommy project on the machine labelled `bots`, when this client has it
 * and the item's desk was read from that machine (or from no known one).
 */
export function fallbackDestination(
  environments: ReadonlyArray<{ readonly environmentId: string; readonly label: string }>,
  projects: ReadonlyArray<RoutingProject>,
  deskEnvironmentId?: string | null | undefined,
): BoardAnswerDestination | null {
  const environmentIds = new Set(
    environments
      .filter((environment) => sameName(environment.label, BOARD_FALLBACK_ENVIRONMENT))
      .map((environment) => environment.environmentId)
      .filter((id) => !deskEnvironmentId || id === deskEnvironmentId),
  );
  const project = projects.find(
    (candidate) =>
      !candidate.archivedAt &&
      environmentIds.has(candidate.environmentId) &&
      sameName(candidate.title, BOARD_FALLBACK_PROJECT),
  );
  return project === undefined
    ? null
    : {
        kind: "new",
        environmentId: project.environmentId,
        projectId: project.id,
        projectTitle: project.title,
      };
}

export interface BoardAnswerRouting {
  /** Picked on this Mac for this item, if any. */
  readonly override: BoardAnswerDestination | null;
  /** The item's `thread` (board.py fills it from the desk's board.json when the item has none). */
  readonly itemThread: string | null;
  /** The desk's board.json `thread`. */
  readonly deskThread: string | null;
  /** A new thread in the desk's own project (see matchDeskProjects), when this client lists it. */
  readonly deskProject: BoardAnswerDestination | null;
  /**
   * The thread Open in <desk> uses: the desk project's pinned or latest thread. Offered under
   * Change only: a desk with no main thread (a topic hub) has no thread of its own to answer in.
   */
  readonly deskLiveThread: BoardThreadRef | null;
  /** Drommy on bots, the last resort. */
  readonly fallback: BoardAnswerDestination | null;
  /** Leaves out threads that are gone; without it every link's thread counts as there. */
  readonly findThread?: FindBoardThread | undefined;
}

/** The threads an item's routing looks up. */
export const boardRoutingRefs = (
  row: { readonly item: Pick<BoardItem, "thread">; readonly desk: Pick<BoardDesk, "thread"> },
  override: BoardAnswerDestination | null,
): ReadonlyArray<BoardLinkRef | null> => [
  override?.kind === "thread" ? override : null,
  writtenThreadRef(row.item.thread),
  writtenThreadRef(row.desk.thread),
];

/** The places an item's answers can go, as this client sees its projects and threads. */
export function boardItemRouting(
  row: { readonly item: Pick<BoardItem, "thread">; readonly desk: BoardDesk },
  override: BoardAnswerDestination | null,
  context: {
    readonly environments: ReadonlyArray<{
      readonly environmentId: string;
      readonly label: string;
    }>;
    readonly projects: ReadonlyArray<BoardProjectInput>;
    readonly threads: ReadonlyArray<BoardThreadInput>;
    readonly findThread?: FindBoardThread | undefined;
  },
): BoardAnswerRouting {
  const project = matchDeskProjects(row.desk, context.projects)[0];
  return {
    override,
    itemThread: row.item.thread,
    deskThread: row.desk.thread,
    deskProject:
      project === undefined
        ? null
        : {
            kind: "new",
            environmentId: project.environmentId,
            projectId: project.id,
            projectTitle: project.title,
          },
    // Scans every thread, and only the answer menu reads it.
    get deskLiveThread() {
      return findDeskThreadRef(row.desk, context.projects, context.threads);
    },
    fallback: fallbackDestination(context.environments, context.projects, row.desk.environmentId),
    findThread: context.findThread,
  };
}

/**
 * Where an answer goes: this Mac's pick, else the item's thread, else the desk's board.json
 * thread, else a new thread in the desk's project, else a new thread in Drommy on bots. A thread
 * that is gone is passed over. Never a thread neither names: whatever was busy last in a hub
 * desk's project isn't its thread.
 */
export function resolveBoardAnswerTarget(routing: BoardAnswerRouting): BoardAnswerTarget {
  const pick = presentPick(routing.override, routing.findThread);
  if (pick !== null) return pick;
  if (routing.itemThread !== null) {
    const own = threadLinkDestination(routing.itemThread, routing.findThread);
    if (own === null) return { kind: "bad-link" };
    if (own !== "gone") return own;
  }
  return (
    presentDestination(threadLinkDestination(routing.deskThread, routing.findThread)) ??
    routing.deskProject ??
    routing.fallback ?? { kind: "none" }
  );
}

/**
 * The thread this ask names, or was sent to by hand, is gone and its desk has no thread or project
 * to take its answers instead: anywhere else is a new choice.
 */
export const boardAnswerNeedsPlace = (routing: BoardAnswerRouting): boolean =>
  (routing.override === null
    ? threadLinkDestination(routing.itemThread, routing.findThread) === "gone"
    : presentPick(routing.override, routing.findThread) === null) &&
  ![routing.itemThread, routing.deskThread].some(
    (href) => presentDestination(threadLinkDestination(href, routing.findThread)) !== null,
  ) &&
  routing.deskProject === null;

export type BoardAnswerChoiceRole =
  | "item"
  | "desk"
  | "deskLatest"
  | "project"
  | "fallback"
  | "pinned"
  | "recent";

export interface BoardAnswerChoice {
  readonly key: string;
  readonly role: BoardAnswerChoiceRole;
  readonly destination: BoardAnswerDestination;
  /** The project the thread sits in or the new thread starts in, when this client lists it. */
  readonly projectId: string | null;
}

const BOARD_RECENT_THREAD_LIMIT = 12;

const time = (iso: string | null) => (iso === null ? 0 : Date.parse(iso) || 0);

/**
 * The places the answer menu offers, each once: the item's thread, the desk's, its project's
 * pinned or latest thread, new threads, then every pinned thread (newest pin first) and the most
 * recently updated threads.
 */
export function boardAnswerChoices(
  routing: BoardAnswerRouting,
  deskProjects: ReadonlyArray<RoutingProject>,
  threads: ReadonlyArray<
    Pick<
      BoardThreadInput,
      | "environmentId"
      | "id"
      | "projectId"
      | "archivedAt"
      | "deletedAt"
      | "lineage"
      | "pinnedAt"
      | "updatedAt"
    >
  >,
): ReadonlyArray<BoardAnswerChoice> {
  const listed = threads.filter(
    (thread) =>
      thread.archivedAt === null &&
      thread.deletedAt === null &&
      isListedThreadLineage(thread.lineage),
  );
  const pinned = listed
    .filter((thread) => thread.pinnedAt !== null)
    .toSorted((a, b) => time(b.pinnedAt) - time(a.pinnedAt));
  const recent = listed
    .filter((thread) => thread.pinnedAt === null)
    .toSorted((a, b) => time(b.updatedAt) - time(a.updatedAt))
    .slice(0, BOARD_RECENT_THREAD_LIMIT);
  const asThread = (
    role: BoardAnswerChoiceRole,
    thread: (typeof listed)[number],
  ): [BoardAnswerChoiceRole, BoardAnswerDestination] => [
    role,
    { kind: "thread", environmentId: thread.environmentId, threadId: thread.id },
  ];
  const candidates: Array<[BoardAnswerChoiceRole, BoardAnswerDestination | null]> = [
    ["item", presentDestination(threadLinkDestination(routing.itemThread, routing.findThread))],
    ["desk", presentDestination(threadLinkDestination(routing.deskThread, routing.findThread))],
    [
      "deskLatest",
      routing.deskLiveThread === null ? null : { kind: "thread", ...routing.deskLiveThread },
    ],
    ...deskProjects
      .filter((project) => !project.archivedAt)
      .map((project): [BoardAnswerChoiceRole, BoardAnswerDestination] => [
        "project",
        {
          kind: "new",
          environmentId: project.environmentId,
          projectId: project.id,
          projectTitle: project.title,
        },
      ]),
    ["fallback", routing.fallback],
    ...pinned.map((thread) => asThread("pinned", thread)),
    ...recent.map((thread) => asThread("recent", thread)),
  ];
  const projectId = (destination: BoardAnswerDestination) =>
    destination.kind === "new"
      ? destination.projectId
      : (threads.find(
          (entry) =>
            entry.environmentId === destination.environmentId && entry.id === destination.threadId,
        )?.projectId ?? null);
  const choices: BoardAnswerChoice[] = [];
  for (const [role, destination] of candidates) {
    if (destination === null) continue;
    const key = boardDestinationKey(destination);
    if (choices.some((choice) => choice.key === key)) continue;
    choices.push({ key, role, destination, projectId: projectId(destination) });
  }
  return choices;
}
