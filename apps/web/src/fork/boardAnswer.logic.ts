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

type BoardLinkRef = { readonly environmentId: string; readonly threadId: string };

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

/** A `t3-thread://` (or desktop `t3code://threads/`) link as a destination, or null. */
export function threadLinkDestination(href: string | null): BoardAnswerDestination | null {
  const ref = boardThreadLinkRef(href);
  return ref === null ? null : { kind: "thread", ...ref };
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
}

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
  };
}

/**
 * Where an answer goes: this Mac's pick, else the item's thread, else the desk's board.json
 * thread, else a new thread in the desk's project, else a new thread in Drommy on bots. Never a
 * thread neither names: whatever was busy last in a hub desk's project isn't its thread.
 */
export function resolveBoardAnswerTarget(routing: BoardAnswerRouting): BoardAnswerTarget {
  if (routing.override !== null) return routing.override;
  if (routing.itemThread !== null) {
    return threadLinkDestination(routing.itemThread) ?? { kind: "bad-link" };
  }
  return (
    threadLinkDestination(routing.deskThread) ??
    routing.deskProject ??
    routing.fallback ?? { kind: "none" }
  );
}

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
    ["item", threadLinkDestination(routing.itemThread)],
    ["desk", threadLinkDestination(routing.deskThread)],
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
