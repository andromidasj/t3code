import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { boardProjectKey, matchDeskProjects, type BoardProjectInput } from "./board.logic";
import type { BoardData } from "./boardData";
import type { ThreadPlacementOverrides } from "./forkSettings";
import type {
  InboxItemEntry,
  InboxModel,
  InboxProjectEntry,
  InboxReplyEntry,
  InboxRequestEntry,
} from "./inbox.logic";
import type { InboxRunEntry } from "./inboxRuns.logic";
import {
  isInboxLane,
  isThreadRunning,
  isWaitingOnUser,
  sidebarThreadKey,
} from "./sidebarHierarchy";
import { indexLineageThreads, lineageAncestorKeys, type LauncherEdges } from "./sidebarLineage";

const time = (iso: string | null | undefined) => {
  const value = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(value) ? 0 : value;
};

/** Who the desk's composer writes to. Only the user changes it; the route holds it. */
export type DeskTarget =
  | { readonly kind: "new" }
  | { readonly kind: "ask"; readonly key: string }
  | { readonly kind: "request"; readonly key: string }
  | ({ readonly kind: "thread" } & ScopedThreadRef);

export const NEW_WORK: DeskTarget = { kind: "new" };

export interface DeskTargetSearch {
  readonly inboxItem?: string | undefined;
  readonly inboxRequest?: string | undefined;
  readonly deskThread?: string | undefined;
}

/** A thread as the route names it, `environment:thread`; null for anything else. */
export function parseDeskThread(value: unknown): ScopedThreadRef | null {
  return typeof value === "string" && value.length <= 400 ? parseScopedThreadKey(value) : null;
}

export function deskTargetFromSearch(search: DeskTargetSearch): DeskTarget {
  if (search.inboxItem !== undefined) return { kind: "ask", key: search.inboxItem };
  if (search.inboxRequest !== undefined) return { kind: "request", key: search.inboxRequest };
  const thread = parseDeskThread(search.deskThread);
  return thread === null ? NEW_WORK : { kind: "thread", ...thread };
}

export function deskTargetSearch(target: DeskTarget): DeskTargetSearch {
  switch (target.kind) {
    case "new":
      return {};
    case "ask":
      return { inboxItem: target.key };
    case "request":
      return { inboxRequest: target.key };
    case "thread":
      return { deskThread: scopedThreadKey(target) };
  }
}

export type DeskMovingState = "failed" | "stalled" | "waiting" | "working";

const STATE_ORDER: Readonly<Record<DeskMovingState, number>> = {
  failed: 0,
  stalled: 1,
  waiting: 2,
  working: 3,
};

/** One thing at work inside an effort: a thread, a job from a desk's feed, or an answered ask. */
export type DeskMovingPart = {
  readonly key: string;
  readonly title: string;
  readonly state: DeskMovingState;
  readonly at: string | null;
} & (
  | { readonly kind: "thread"; readonly thread: EnvironmentThreadShell }
  | { readonly kind: "run"; readonly entry: InboxRunEntry }
  | { readonly kind: "ask"; readonly entry: InboxItemEntry }
);

/** An effort or project with something at work in it: one line of Moving. */
export interface DeskMovingEntry {
  readonly kind: "moving";
  readonly key: string;
  /** Empty for a thread with no title. */
  readonly title: string;
  readonly state: DeskMovingState;
  readonly at: string | null;
  /** Its parts, failed and stalled first, then newest activity first. */
  readonly parts: ReadonlyArray<DeskMovingPart>;
  /** The thread a message about it goes to: its project's or its first thread. */
  readonly thread: ScopedThreadRef | null;
  readonly pulls: DeskPulls;
}

/** The open pull requests of an effort, counted once each. */
export interface DeskPulls {
  readonly open: number;
  readonly failing: number;
  readonly pending: number;
  readonly passing: number;
}

/** Open pull requests across `threads` by their last synced checks, each repository's number once. */
export function deskPulls(threads: Iterable<Pick<EnvironmentThreadShell, "pullRequests">>) {
  const seen = new Set<string>();
  const pulls = { open: 0, failing: 0, pending: 0, passing: 0 };
  for (const thread of threads) {
    for (const link of thread.pullRequests ?? []) {
      if (seen.has(link.url) || link.snapshot?.state !== "open") continue;
      seen.add(link.url);
      pulls.open += 1;
      const checks = link.snapshot.checksState;
      if (checks === "failing") pulls.failing += 1;
      else if (checks === "pending") pulls.pending += 1;
      else if (checks === "passing") pulls.passing += 1;
    }
  }
  return pulls;
}

/**
 * Moving: the Space's running, waiting, stalled and failed work, one entry per effort. An effort is
 * the Board project that reaches the thread, else the oldest thread above it that isn't a desk's own
 * main thread (`deskThreads`), which starts unrelated work.
 */
export function deskMoving(input: {
  readonly model: Pick<InboxModel, "runs" | "lanes" | "inflight" | "projects">;
  /** The Space's threads. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** Every thread this client holds, for what a thread came from. */
  readonly allThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly launchers: LauncherEdges;
  readonly deskThreads: ReadonlySet<string>;
  readonly isLive: (thread: EnvironmentThreadShell) => boolean;
  readonly placementOverrides?: ThreadPlacementOverrides | undefined;
}): ReadonlyArray<DeskMovingEntry> {
  const { model, launchers, deskThreads } = input;
  const index = indexLineageThreads(input.allThreads);
  const groups = new Map<
    string,
    {
      readonly title: string;
      readonly project: InboxProjectEntry | null;
      readonly root: EnvironmentThreadShell | null;
      readonly parts: DeskMovingPart[];
    }
  >();
  const add = (
    part: DeskMovingPart,
    project: InboxProjectEntry | null,
    root: EnvironmentThreadShell | null,
  ) => {
    const key =
      project !== null
        ? `project:${project.key}`
        : root !== null
          ? `thread:${sidebarThreadKey(root)}`
          : `${part.kind}:${part.key}`;
    const group = groups.get(key);
    if (group !== undefined) group.parts.push(part);
    else {
      const title = project?.project.name || root?.title || part.title;
      groups.set(key, { title, project, root, parts: [part] });
    }
  };
  const projectOf = (threadKey: string) =>
    model.projects.find((project) => project.project.lineage.has(threadKey)) ?? null;
  const addThread = (thread: EnvironmentThreadShell, state: DeskMovingState, at: string | null) => {
    const key = sidebarThreadKey(thread);
    const above = lineageAncestorKeys(thread, index, launchers).filter(
      (ancestor) => !deskThreads.has(ancestor),
    );
    const root = index.get(above.at(-1) ?? key) ?? thread;
    add({ kind: "thread", key, title: thread.title, state, at, thread }, projectOf(key), root);
  };

  for (const lane of [...model.lanes.working, ...model.lanes.finished]) {
    if (lane.status === "finished" || lane.status === "snoozed") continue;
    addThread(lane.thread, lane.status, lane.at);
  }
  for (const thread of input.threads) {
    // A bot's own threads are the model's lanes; one waiting on the user is Needs you's.
    if (
      isInboxLane(thread, input.placementOverrides) ||
      isWaitingOnUser(thread) ||
      !input.isLive(thread)
    )
      continue;
    const failed = thread.latestRun?.status === "failed";
    if (!failed && !isThreadRunning(thread)) continue;
    addThread(thread, failed ? "failed" : "working", threadAt(thread));
  }
  for (const entry of model.runs) {
    // By key, as a named project's job is listed under a copy that names it.
    const project =
      model.projects.find((candidate) => candidate.runs.some(({ key }) => key === entry.key)) ??
      null;
    const stalled = entry.run.state === "stalled" || entry.run.state === "offline";
    add(
      {
        kind: "run",
        key: entry.key,
        title: entry.run.title,
        state: stalled ? "stalled" : "working",
        at: entry.at,
        entry,
      },
      project,
      null,
    );
  }
  const stuck = new Set(model.inflight.stuck);
  for (const entry of [...model.inflight.stuck, ...model.inflight.acting]) {
    const state = stuck.has(entry) ? "stalled" : "working";
    const { ask } = entry.row.item;
    add({ kind: "ask", key: entry.key, title: ask, state, at: entry.at, entry }, null, null);
  }

  return [...groups]
    .map(([key, { title, project, root, parts }]): DeskMovingEntry => {
      const ordered = parts.toSorted(compareMoving);
      const threads = ordered.flatMap((part) => (part.kind === "thread" ? [part.thread] : []));
      return {
        kind: "moving",
        key,
        title,
        state: ordered[0]!.state,
        at: ordered.reduce<string | null>(
          (latest, part) => (time(part.at) > time(latest) ? part.at : latest),
          null,
        ),
        parts: ordered,
        thread: movingThread(project, root, index),
        pulls: deskPulls(root === null ? threads : [root, ...threads]),
      };
    })
    .toSorted(compareMoving);
}

const compareMoving = (
  a: Pick<DeskMovingEntry, "state" | "at">,
  b: Pick<DeskMovingEntry, "state" | "at">,
) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || time(b.at) - time(a.at);

const threadAt = (thread: EnvironmentThreadShell): string | null =>
  thread.latestRun?.startedAt ?? thread.latestUserMessageAt ?? null;

function movingThread(
  project: InboxProjectEntry | null,
  root: EnvironmentThreadShell | null,
  index: ReadonlyMap<string, EnvironmentThreadShell>,
): ScopedThreadRef | null {
  const ref = project?.project.thread ?? null;
  if (ref !== null) {
    const place = scopeThreadRef(
      EnvironmentId.make(ref.environmentId),
      ThreadId.make(ref.threadId),
    );
    if (index.has(scopedThreadKey(place))) return place;
  }
  return root === null ? null : { environmentId: root.environmentId, threadId: root.id };
}

export type DeskSection = "needs" | "back" | "moving";
export type DeskRow = InboxItemEntry | InboxRequestEntry | InboxReplyEntry | DeskMovingEntry;

export type DeskSections = Readonly<Record<DeskSection, ReadonlyArray<DeskRow>>>;

/** Where an open row sat as it opened, and what it was, so it stays there until it is closed. */
export interface DeskHold {
  readonly section: DeskSection;
  readonly index: number;
  readonly row: DeskRow;
}

const DESK_SECTIONS = ["needs", "back", "moving"] as const;

/** What a row is about, the same in every section: an answered ask or thread is one row of Moving. */
const deskRowSubject = (row: DeskRow): string => {
  const only = row.kind === "moving" && row.parts.length === 1 ? row.parts[0]! : null;
  if (only?.kind === "ask") return only.entry.key;
  return only?.kind === "thread" ? only.key : row.key;
};

/**
 * The holds with each open Moving row whose work came back turned into what it is now, an ask that
 * needs the user again or a thread's answer, in the same place. The same map when none did.
 */
export function turnDeskHolds(
  live: DeskSections,
  holds: ReadonlyMap<string, DeskHold>,
): ReadonlyMap<string, DeskHold> {
  let turned = false;
  const next = [...holds].map(([key, hold]) => {
    const { row } = hold;
    if (row.kind !== "moving" || live.moving.some((entry) => entry.key === row.key)) {
      return [key, hold] as const;
    }
    const subject = deskRowSubject(row);
    const now =
      live.needs.find((entry) => entry.key === subject) ??
      live.back.find((entry) => entry.key === subject || `thread:${entry.key}` === row.key);
    if (now === undefined) return [key, hold] as const;
    turned = true;
    return [now.key, { ...hold, row: now }] as const;
  });
  return turned ? new Map(next) : holds;
}

/**
 * The page's rows with the open ones held where they were opened: a row that is answered, read or
 * reordered meanwhile keeps its section and place, and lists nowhere else.
 */
export function holdDeskRows(
  live: DeskSections,
  holds: ReadonlyMap<string, DeskHold>,
): DeskSections {
  if (holds.size === 0) return live;
  const open = [...holds.values()].map(({ section, index, row }) => ({
    section,
    index,
    row: live[section].find((entry) => entry.key === row.key) ?? row,
  }));
  // By what an open row shows now: a project's may be about another of its threads since.
  const subjects = new Set(open.map(({ row }) => deskRowSubject(row)));
  const held = (section: DeskSection) => {
    const rows = live[section].filter((row) => !subjects.has(deskRowSubject(row)));
    const placed = open
      .filter((hold) => hold.section === section)
      .toSorted((a, b) => a.index - b.index);
    for (const { index, row } of placed) rows.splice(Math.min(index, rows.length), 0, row);
    return rows;
  };
  return { needs: held("needs"), back: held("back"), moving: held("moving") };
}

/** Where `key` lists now, to hold it there; null when the page doesn't list it. */
export function findDeskRow(sections: DeskSections, key: string): DeskHold | null {
  for (const section of DESK_SECTIONS) {
    const index = sections[section].findIndex((row) => row.key === key);
    if (index >= 0) return { section, index, row: sections[section][index]! };
  }
  return null;
}

/** The row a target opens, or null for new work or a thread the page lists no row of. */
export function deskTargetRow(sections: DeskSections, target: DeskTarget): DeskHold | null {
  switch (target.kind) {
    case "new":
      return null;
    case "ask":
      return findDeskRow(sections, target.key) ?? findDeskRow(sections, `ask:${target.key}`);
    case "request":
      return findDeskRow(sections, target.key);
    case "thread": {
      const key = scopedThreadKey(target);
      const direct = findDeskRow(sections, key) ?? findDeskRow(sections, `thread:${key}`);
      if (direct !== null) return direct;
      const index = sections.moving.findIndex(
        (row) =>
          row.kind === "moving" &&
          ((row.thread !== null && scopedThreadKey(row.thread) === key) ||
            row.parts.some((part) => part.kind === "thread" && part.key === key)),
      );
      return index < 0 ? null : { section: "moving", index, row: sections.moving[index]! };
    }
  }
}

/** What choosing a row points the composer at; null for one with no thread to write to. */
export function deskRowTarget(row: DeskRow): DeskTarget | null {
  switch (row.kind) {
    case "item":
      return { kind: "ask", key: row.key };
    case "request":
      return { kind: "request", key: row.key };
    case "reply":
      return {
        kind: "thread",
        environmentId: row.thread.environmentId,
        threadId: row.thread.id,
      };
    case "moving": {
      const only = row.parts.length === 1 ? row.parts[0]! : null;
      if (only?.kind === "ask") return { kind: "ask", key: only.entry.key };
      return row.thread === null ? null : { kind: "thread", ...row.thread };
    }
  }
}

export interface DeskHubChoice<P> {
  /** Where new work goes; null until the user picks one of `choices`. */
  readonly hub: P | null;
  /** The Space's desk projects first, then its other projects. */
  readonly choices: ReadonlyArray<P>;
}

/**
 * The project new work in a Space starts in: the one picked on this device while the Space still
 * has it, else its desks' only project, else its only project. Between several it is never guessed.
 */
export function deskHub<P extends BoardProjectInput>(input: {
  /** The Space's Board; null while unread. */
  readonly data: BoardData | null;
  /** The Space's projects. */
  readonly projects: ReadonlyArray<P>;
  readonly picked: string | null;
  /** What this gave when the Board was last read, for while it can't be. */
  readonly known: string | null;
}): DeskHubChoice<P> {
  const { projects, picked } = input;
  const keyOf = (project: P) => boardProjectKey(project.environmentId, project.id);
  const matched = new Set(
    (input.data?.desks ?? []).flatMap((desk) => matchDeskProjects(desk, projects)).map(keyOf),
  );
  const desks = projects.filter((project) => matched.has(keyOf(project)));
  const choices = [...desks, ...projects.filter((project) => !matched.has(keyOf(project)))];
  const chosen =
    projects.find((project) => keyOf(project) === picked) ??
    (input.data === null ? projects.find((project) => keyOf(project) === input.known) : undefined);
  const only = desks.length === 1 ? desks[0]! : projects.length === 1 ? projects[0]! : null;
  return { hub: chosen ?? only, choices };
}

// Words that say nothing about which thread is meant.
const COMMON_WORDS = new Set(
  (
    "about after again also and any are ask back can check could did does done for from get give has " +
    "have hello help how into its just let like look make more need new not now off one our out " +
    "please put see set should some start still take tell than thank thanks that the their them then " +
    "there these they thing this update use want was were what when where which who why will with " +
    "work would you your"
  ).split(" "),
);

const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3 && !COMMON_WORDS.has(word)),
  );

/** One word starts the other, so "surveys" finds "survey". */
const sameWord = (a: string, b: string) =>
  a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/**
 * The threads a new message may belong to, best first: at least two of a title's words, or one long
 * word few other titles have. Titles sharing a prefix don't match on it alone, since a word counts
 * for less the more titles have it.
 */
export function matchDeskThreads<T extends { readonly title: string; readonly at: number }>(
  text: string,
  threads: ReadonlyArray<T>,
  limit = 3,
): ReadonlyArray<T> {
  const asked = [...words(text.slice(0, 400))];
  if (asked.length === 0) return [];
  const titles = threads.map((thread) => ({ thread, words: [...words(thread.title)] }));
  const weight = new Map(
    asked.map((word) => {
      const having = titles.filter((title) => title.words.some((own) => sameWord(own, word)));
      return [
        word,
        { count: having.length, score: Math.log((threads.length + 1) / (having.length || 1)) },
      ];
    }),
  );
  return titles
    .flatMap(({ thread, words: own }) => {
      const hits = asked.filter((word) => own.some((candidate) => sameWord(candidate, word)));
      const rare = hits.some((word) => word.length >= 5 && weight.get(word)!.count <= 2);
      if (hits.length < 2 && !rare) return [];
      const score = hits.reduce((sum, word) => sum + weight.get(word)!.score, 0);
      return score <= 0 ? [] : [{ thread, score }];
    })
    .toSorted((a, b) => b.score - a.score || b.thread.at - a.thread.at)
    .slice(0, limit)
    .map(({ thread }) => thread);
}

/** Markdown's blocks, a fenced one whole whatever blank lines it holds. */
function markdownBlocks(text: string): ReadonlyArray<string> {
  const blocks: string[][] = [[]];
  let fenced = false;
  for (const line of text.split("\n")) {
    if (line.trim() === "" && !fenced) blocks.push([]);
    else blocks.at(-1)!.push(line);
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
  }
  return blocks.filter((block) => block.length > 0).map((block) => block.join("\n"));
}

/** The end of a long answer, cut between blocks, and whether anything was left out. */
export function answerEnd(
  text: string,
  limit = 900,
): { readonly text: string; readonly cut: boolean } {
  const blocks = markdownBlocks(text.trim());
  let from = Math.max(0, blocks.length - 1);
  let length = blocks[from]?.length ?? 0;
  while (from > 0 && length + blocks[from - 1]!.length <= limit) {
    from -= 1;
    length += blocks[from]!.length;
  }
  return { text: blocks.slice(from).join("\n\n"), cut: from > 0 };
}
