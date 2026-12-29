import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";

import { resolveThreadLastVisitedAt } from "~/components/Sidebar.logic";

import { lastActivityMs } from "./hybridThreads.logic";
import {
  inboxThreadRequest,
  isInboxRowNow,
  type InboxItemEntry,
  type InboxModel,
  type InboxRequestEntry,
  type InboxRequestKind,
} from "./inbox.logic";
import { isThreadRunning, sidebarThreadKey } from "./sidebarHierarchy";
import { isDelegatedTaskThread, isForkListedLineage } from "./sidebarLineage";
import { listedAbove, topOwner, type ThreadOwnership } from "./workstreamOwners.logic";

type Thread = EnvironmentThreadShell;

/** Where a thread stands, most pressing first. Every Workstreams surface and count reads this one. */
export const WORK_STATES = ["needs", "failed", "working", "waiting", "done"] as const;
export type WorkState = (typeof WORK_STATES)[number];

const STATE_RANK: Readonly<Record<WorkState, number>> = {
  needs: 0,
  failed: 1,
  working: 2,
  waiting: 3,
  done: 4,
};

/** The most pressing of `states`; done for none. */
export const worstState = (states: Iterable<WorkState>): WorkState => {
  let worst: WorkState = "done";
  for (const state of states) if (STATE_RANK[state] < STATE_RANK[worst]) worst = state;
  return worst;
};

/** How a thread came to be under its owner: a review of a pull request, a task it handed out, or a lane it launched. */
export type CrewRole = "review" | "task" | "lane";

export interface WorkThread {
  readonly key: string;
  readonly thread: Thread;
  readonly state: WorkState;
  /** What it asks for, while it needs the user. */
  readonly request: InboxRequestKind | null;
  /** The user's own thread, or one they wrote in, finished with something they haven't opened. */
  readonly unread: boolean;
  /** Its machine isn't connected, so this is how it last stood. */
  readonly offline: boolean;
  readonly snoozed: boolean;
  /** When it last moved (ms). */
  readonly at: number;
}

export interface CrewMember extends WorkThread {
  readonly role: CrewRole;
  /** The thread right above it. */
  readonly ownerKey: string;
}

export interface WorkPullRequest {
  /** Its host, repository and number: one entry however many threads link it. */
  readonly key: string;
  readonly link: ThreadPullRequestLink;
  /** The thread that works on it, else the first that links it. */
  readonly thread: Thread;
}

export interface Workstream extends WorkThread {
  /** The root's own state; `state` is the whole effort's. */
  readonly ownState: WorkState;
  /** Everything under it that isn't put away, most pressing first. */
  readonly crew: ReadonlyArray<CrewMember>;
  /** What was settled under it, newest first. */
  readonly putAway: ReadonlyArray<CrewMember>;
  /** The Board's asks on its threads, in Needs you's order. */
  readonly asks: ReadonlyArray<InboxItemEntry>;
  readonly pullRequests: ReadonlyArray<WorkPullRequest>;
  readonly counts: Readonly<Record<WorkState, number>>;
}

export interface UnlinkedGroup {
  /** The project's key; its threads were started by agents and nothing says by which. */
  readonly projectKey: string;
  readonly streams: ReadonlyArray<Workstream>;
}

export interface WorkstreamsModel {
  /** The user's efforts with something under them, plus single threads that need them or failed. */
  readonly efforts: ReadonlyArray<Workstream>;
  /** Their threads with nothing under them. */
  readonly oneOffs: ReadonlyArray<Workstream>;
  readonly unlinked: ReadonlyArray<UnlinkedGroup>;
  /** Agents' threads whose launcher is still being read; one that can't wait is listed anyway. */
  readonly placing: number;
  /** Asks no effort holds, listed on their own. */
  readonly looseAsks: ReadonlyArray<InboxItemEntry>;
  /** Threads that wait on the user and aren't crew, as a side chat isn't. */
  readonly looseThreads: ReadonlyArray<WorkThread>;
}

export const EMPTY_WORKSTREAMS: WorkstreamsModel = {
  efforts: [],
  oneOffs: [],
  unlinked: [],
  placing: 0,
  looseAsks: [],
  looseThreads: [],
};

export interface WorkRules {
  readonly now: string;
  readonly localLastVisitedAt: Readonly<Record<string, string>>;
  /** The machines connected now. */
  readonly connected: ReadonlySet<string>;
}

/** The user started the thread or wrote in it. */
export const isUsersThread = (thread: Thread): boolean =>
  thread.source.createdBy === "user" || thread.latestUserAuthoredMessageAt != null;

const isPutAway = (thread: Thread) => thread.settledOverride === "settled";

/** Where one thread stands (WORK_STATES), alone. */
export function workThread(thread: Thread, rules: WorkRules): WorkThread {
  const key = sidebarThreadKey(thread);
  const visited = {
    ...thread,
    lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, rules.localLastVisitedAt[key]),
  };
  const users = isUsersThread(thread);
  const offline = !rules.connected.has(thread.environmentId);
  const snoozed = effectiveSnoozed(thread, { now: rules.now });
  const request = inboxThreadRequest(thread);
  // Opening it doesn't recover it: only another run or settling it does.
  const failed = thread.latestRun?.status === "failed";
  const running = isThreadRunning(thread);
  const state: WorkState =
    request !== null
      ? "needs"
      : isPutAway(thread)
        ? "done"
        : snoozed
          ? "waiting"
          : failed
            ? "failed"
            : running
              ? offline || thread.blockedOnThreadWait === true
                ? "waiting"
                : "working"
              : "done";
  return {
    key,
    thread,
    state,
    request: request?.kind ?? null,
    unread: users && state === "done" && hasUnseenCompletion(visited),
    offline,
    snoozed,
    at: lastActivityMs(thread),
  };
}

const roleOf = (thread: Thread): CrewRole =>
  thread.pullRequests.some((link) => link.reviewTarget === true)
    ? "review"
    : thread.delegatedFrom != null || isDelegatedTaskThread(thread)
      ? "task"
      : "lane";

const pullRequestKey = (link: ThreadPullRequestLink) =>
  `${link.host}/${link.repository}#${link.number}`.toLowerCase();

const PULL_REQUEST_STATE_RANK = { open: 0, merged: 1, closed: 2 } as const;

/**
 * The pull requests on `threads`, one entry each: the freshest snapshot any of them has, on the
 * thread that works on it before one that reviews it. Open first, then merged, then closed.
 */
export function rollUpPullRequests(threads: ReadonlyArray<Thread>): ReadonlyArray<WorkPullRequest> {
  const found = new Map<string, WorkPullRequest>();
  const syncedAt = (link: ThreadPullRequestLink) => Date.parse(link.snapshot?.syncedAt ?? "") || 0;
  for (const thread of threads) {
    for (const link of thread.pullRequests) {
      // The user unlinked it, and it stays only so nothing links it back.
      if (link.source === "stack-dismissed") continue;
      const key = pullRequestKey(link);
      const known = found.get(key);
      if (known === undefined) {
        found.set(key, { key, link, thread });
        continue;
      }
      const authors = known.link.reviewTarget === true && link.reviewTarget !== true;
      const fresher = syncedAt(link) > syncedAt(known.link);
      found.set(key, {
        key,
        link: {
          ...known.link,
          snapshot: fresher ? link.snapshot : known.link.snapshot,
          ...(authors ? { reviewTarget: false } : {}),
        },
        thread: authors ? thread : known.thread,
      });
    }
  }
  const rank = (entry: WorkPullRequest) =>
    PULL_REQUEST_STATE_RANK[entry.link.snapshot?.state ?? "open"];
  return [...found.values()].toSorted((a, b) => rank(a) - rank(b) || b.link.number - a.link.number);
}

/** What a pull request waits on, the first that applies, as the pull request list words it. */
export type PullRequestVerdict =
  | "merged"
  | "closed"
  | "unknown"
  | "failing"
  | "conflicts"
  | "changes"
  | "draft"
  | "running"
  | "review"
  | "ready"
  | "passing"
  | "open";

export function pullRequestVerdict(link: ThreadPullRequestLink): PullRequestVerdict {
  const { snapshot } = link;
  if (snapshot === null) return "unknown";
  if (snapshot.state !== "open") return snapshot.state;
  if (snapshot.checksState === "failing") return "failing";
  if (snapshot.mergeability === "conflicting") return "conflicts";
  if (snapshot.reviewDecision === "changes-requested") return "changes";
  if (snapshot.isDraft) return "draft";
  if (snapshot.checksState === "pending") return "running";
  if (snapshot.reviewDecision === "review-required") return "review";
  if (snapshot.reviewDecision === "approved") return "ready";
  return snapshot.checksState === "passing" ? "passing" : "open";
}

const byPressing = (a: WorkThread, b: WorkThread) =>
  STATE_RANK[a.state] - STATE_RANK[b.state] ||
  Number(b.unread) - Number(a.unread) ||
  b.at - a.at ||
  (a.key < b.key ? -1 : 1);

/** Everything under `key`, however deep, that the sidebar could list: live and put away apart. */
export interface Crew {
  readonly crew: ReadonlyArray<CrewMember>;
  readonly putAway: ReadonlyArray<CrewMember>;
}

export const NO_CREW: Crew = { crew: [], putAway: [] };

/** The threads right under each owner, over every loaded thread. */
export function ownedByOwner<T extends Thread>(
  threads: ReadonlyArray<T>,
  ownership: ReadonlyMap<string, ThreadOwnership>,
): ReadonlyMap<string, ReadonlyArray<T>> {
  const owned = new Map<string, T[]>();
  for (const thread of threads) {
    const above = ownership.get(sidebarThreadKey(thread));
    if (above?.kind !== "owned") continue;
    const list = owned.get(above.owner);
    if (list === undefined) owned.set(above.owner, [thread]);
    else list.push(thread);
  }
  return owned;
}

/**
 * The crew under one thread. A provider's own subagents, side chats and workflow steps list inside
 * their thread, so they aren't crew, but a lane one of them launched is.
 */
export function crewUnder(
  key: string,
  owned: ReadonlyMap<string, ReadonlyArray<Thread>>,
  rules: WorkRules,
): Crew {
  if (!owned.has(key)) return NO_CREW;
  const crew: CrewMember[] = [];
  const putAway: CrewMember[] = [];
  const queue = [{ from: key, ownerKey: key }];
  for (const { from, ownerKey } of queue) {
    for (const thread of owned.get(from) ?? []) {
      const own = sidebarThreadKey(thread);
      const listed = isForkListedLineage(thread) && thread.archivedAt === null;
      queue.push({ from: own, ownerKey: listed ? own : ownerKey });
      if (!listed) continue;
      const member = { ...workThread(thread, rules), role: roleOf(thread), ownerKey };
      if (isPutAway(thread) && member.state === "done") putAway.push(member);
      else crew.push(member);
    }
  }
  return {
    crew: crew.toSorted(byPressing),
    putAway: putAway.toSorted((a, b) => b.at - a.at),
  };
}

const lineageThreads = (root: Thread, { crew, putAway }: Crew) => [
  root,
  ...crew.map((member) => member.thread),
  ...putAway.map((member) => member.thread),
];

const isOpen = (entry: WorkPullRequest) => (entry.link.snapshot?.state ?? "open") === "open";

/**
 * Whether an effort still belongs on the overview: put away, snoozed or archived, only what is
 * under it that isn't finished keeps it there.
 */
function staysListed(stream: Workstream): boolean {
  const root = stream.thread;
  const under = worstState(stream.crew.map((member) => member.state));
  if (root.archivedAt !== null || isPutAway(root)) {
    return stream.asks.length > 0 || under !== "done" || stream.ownState === "needs";
  }
  if (stream.snoozed) {
    return (
      stream.asks.length > 0 ||
      stream.ownState === "needs" ||
      STATE_RANK[under] < STATE_RANK.waiting
    );
  }
  return true;
}

/** An effort's state and counts, over its root, its crew and its asks. */
function tally(
  own: WorkState,
  crew: ReadonlyArray<WorkThread>,
  asks: ReadonlyArray<InboxItemEntry>,
): Pick<Workstream, "state" | "counts"> {
  const counts = { needs: asks.length, failed: 0, working: 0, waiting: 0, done: 0 };
  for (const state of [own, ...crew.map((member) => member.state)]) counts[state] += 1;
  return { counts, state: WORK_STATES.find((state) => counts[state] > 0) ?? "done" };
}

/**
 * The shown Space's efforts: each of the user's threads with everything under it, then what an
 * agent started that nothing names a launcher for, by project. `inSpace` picks roots, so an effort
 * is whole in its root's Space whatever machines and projects its lanes run in.
 */
export function buildWorkstreams(input: {
  readonly threads: ReadonlyArray<Thread>;
  readonly ownership: ReadonlyMap<string, ThreadOwnership>;
  readonly rules: WorkRules;
  readonly inSpace: (rootKey: string) => boolean;
  /** Needs you's asks of the Space, in its order. */
  readonly asks: ReadonlyArray<InboxItemEntry>;
  /** The Space's threads that wait on the user, as its Inbox lists them. */
  readonly waiting?: ReadonlyArray<Thread>;
  /** The key of the thread an ask is about; null when it only names its desk's own thread. */
  readonly askThreadKey: (ask: InboxItemEntry) => string | null;
  /** The lanes whose launcher is on its way (useLanesBeingPlaced). */
  readonly placing: ReadonlySet<string>;
}): WorkstreamsModel {
  const { ownership, rules } = input;
  const nowMs = Date.parse(rules.now);
  const owned = ownedByOwner(input.threads, ownership);
  const asksByRoot = new Map<string, InboxItemEntry[]>();
  for (const ask of input.asks) {
    const about = input.askThreadKey(ask);
    if (about === null || !ownership.has(about)) continue;
    const root = topOwner(about, ownership);
    const list = asksByRoot.get(root);
    if (list === undefined) asksByRoot.set(root, [ask]);
    else list.push(ask);
  }

  const efforts: Workstream[] = [];
  const oneOffs: Workstream[] = [];
  const unlinked = new Map<string, Workstream[]>();
  const held = new Set<InboxItemEntry>();
  const byKey = new Map(input.threads.map((thread) => [sidebarThreadKey(thread), thread]));
  const isListed = (key: string) => {
    const thread = byKey.get(key);
    return thread !== undefined && isForkListedLineage(thread);
  };
  const shown = new Set<string>();
  let placing = 0;
  for (const thread of input.threads) {
    const key = sidebarThreadKey(thread);
    const above = ownership.get(key);
    if (above === undefined || !isForkListedLineage(thread)) continue;
    // Under nothing that lists, as when a side chat outlives its parent, it stands on its own.
    if (above.kind === "owned" && listedAbove(key, ownership, isListed) !== null) continue;
    if (!input.inSpace(key)) continue;
    const users = isUsersThread(thread);
    const own = workThread(thread, rules);
    const under = crewUnder(key, owned, rules);
    if (above.kind === "unread" && !users && input.placing.has(key)) {
      placing += 1;
      const pressing = worstState([own.state, ...under.crew.map((member) => member.state)]);
      if (pressing !== "needs" && pressing !== "failed") continue;
    }
    const asks = users ? (asksByRoot.get(key) ?? []) : [];
    const pullRequests = rollUpPullRequests(lineageThreads(thread, under));
    const stream: Workstream = {
      ...own,
      ownState: own.state,
      ...tally(own.state, under.crew, asks),
      unread: own.unread || under.crew.some((member) => member.unread),
      at: Math.max(own.at, ...under.crew.map((member) => member.at)),
      ...under,
      asks,
      pullRequests,
    };
    if (!staysListed(stream)) continue;
    for (const ask of asks) held.add(ask);
    for (const member of [own, ...under.crew]) shown.add(member.key);
    if (!users) {
      const projectKey = `${thread.environmentId}:${thread.projectId}`;
      const list = unlinked.get(projectKey);
      if (list === undefined) unlinked.set(projectKey, [stream]);
      else list.push(stream);
      continue;
    }
    const alone = under.crew.length === 0 && asks.length === 0 && !pullRequests.some(isOpen);
    // One that needs the user or failed lists among the efforts, where nothing folds it.
    const calm = stream.state !== "needs" && stream.state !== "failed";
    (alone && calm ? oneOffs : efforts).push(stream);
  }

  const urgent = (stream: Workstream) =>
    stream.counts.needs > stream.asks.length ||
    stream.asks.some((ask) => isInboxRowNow(ask, nowMs));
  const byUrgency = (a: Workstream, b: Workstream) =>
    (a.state === "needs" && b.state === "needs" ? Number(urgent(b)) - Number(urgent(a)) : 0) ||
    byPressing(a, b);
  return {
    efforts: efforts.toSorted(byUrgency),
    oneOffs: oneOffs.toSorted(byPressing),
    unlinked: [...unlinked]
      .map(([projectKey, streams]) => ({ projectKey, streams: streams.toSorted(byPressing) }))
      .toSorted((a, b) => byPressing(a.streams[0]!, b.streams[0]!)),
    placing,
    looseAsks: input.asks.filter((ask) => !held.has(ask)),
    looseThreads: (input.waiting ?? [])
      .filter((thread) => !shown.has(sidebarThreadKey(thread)))
      .map((thread) => workThread(thread, rules)),
  };
}

/** Every ask and thread request in the overview's order: an effort's asks, then its threads'. */
export function workRows(
  inbox: Pick<InboxModel, "requests">,
  model: WorkstreamsModel,
): ReadonlyArray<InboxItemEntry | InboxRequestEntry> {
  const requests = new Map(inbox.requests.map((entry) => [sidebarThreadKey(entry.thread), entry]));
  const requestOf = ({ key }: WorkThread) => {
    const request = requests.get(key);
    return request === undefined ? [] : [request];
  };
  const rows = listedStreams(model).flatMap((stream) => [
    ...stream.asks,
    ...[stream, ...stream.crew].flatMap(requestOf),
  ]);
  return [...rows, ...model.looseThreads.flatMap(requestOf), ...model.looseAsks];
}

/** Every effort and thread of the model, in the order the overview lists its groups. */
export const listedStreams = (model: WorkstreamsModel): ReadonlyArray<Workstream> => [
  ...model.efforts,
  ...model.oneOffs,
  ...model.unlinked.flatMap((group) => group.streams),
];

/** What waits on the user across the model: the one number every Workstreams count shows. */
export const countNeeds = (model: WorkstreamsModel): number =>
  listedStreams(model).reduce(
    (sum, stream) => sum + stream.counts.needs,
    model.looseAsks.length + model.looseThreads.length,
  );

/**
 * The efforts whose title, crew, asks or pull requests hold the query, any case. One matched only
 * by its crew keeps and counts just the matching ones, so a failed lane is found with its effort
 * beside it.
 */
export function searchWorkstreams(
  model: WorkstreamsModel,
  query: string,
  askText: (ask: InboxItemEntry) => string,
): WorkstreamsModel {
  const needle = query.trim().toLowerCase();
  if (needle === "") return model;
  const has = (text: string) => text.toLowerCase().includes(needle);
  const search = (streams: ReadonlyArray<Workstream>) =>
    streams.flatMap((stream) => {
      const named =
        has(stream.thread.title) ||
        stream.pullRequests.some(
          ({ link }) => has(`#${link.number}`) || has(link.snapshot?.title ?? ""),
        );
      if (named) return [stream];
      const match = (member: CrewMember) => has(member.thread.title);
      const crew = stream.crew.filter(match);
      const putAway = stream.putAway.filter(match);
      const asks = stream.asks.filter((ask) => has(askText(ask)));
      return crew.length + putAway.length + asks.length === 0
        ? []
        : [{ ...stream, crew, putAway, asks, ...tally(stream.ownState, crew, asks) }];
    });
  return {
    ...model,
    efforts: search(model.efforts),
    oneOffs: search(model.oneOffs),
    unlinked: model.unlinked
      .map((group) => ({ ...group, streams: search(group.streams) }))
      .filter((group) => group.streams.length > 0),
    looseAsks: model.looseAsks.filter((ask) => has(askText(ask))),
    looseThreads: model.looseThreads.filter(({ thread }) => has(thread.title)),
  };
}

/** How long a finished one-off stays in sight after it last moved or was opened. */
export const ONE_OFF_GRACE_MS = 2 * 60 * 60_000;

/** A one-off to fold away: finished, read, not pinned, and quiet for a while. */
export function isFoldedOneOff(stream: Workstream, rules: WorkRules): boolean {
  if (stream.state !== "done" || stream.unread || stream.thread.pinnedAt != null) return false;
  const visited = resolveThreadLastVisitedAt(
    stream.thread.lastVisitedAt,
    rules.localLastVisitedAt[stream.key],
  );
  const last = Math.max(stream.at, Date.parse(visited ?? "") || 0);
  return Date.parse(rules.now) - last >= ONE_OFF_GRACE_MS;
}

// A shared start counts only up to one of these, so words are never cut in half.
const TITLE_BREAK = /(?:\s[·|–—-]\s|:\s)/gu;

/**
 * Titles with the start they share dropped ("Reader survey: cover" and "Reader survey: proof" read
 * "cover" and "proof"). `context` (the effort's own title) shares it too, and stays whole.
 */
export function trimSharedPrefix(
  titles: ReadonlyArray<string>,
  context: string | null = null,
): ReadonlyArray<string> {
  const prefixes = (title: string) =>
    [...title.matchAll(TITLE_BREAK)].map((match) => title.slice(0, match.index + match[0].length));
  const seen = new Map<string, number>();
  for (const title of titles) {
    for (const prefix of new Set(prefixes(title))) {
      seen.set(prefix.toLowerCase(), (seen.get(prefix.toLowerCase()) ?? 0) + 1);
    }
  }
  const named = context?.trim().toLowerCase() ?? "";
  return titles.map((title) => {
    const shared = prefixes(title).findLast((prefix) => {
      const start = prefix.toLowerCase();
      return (
        (seen.get(start) ?? 0) > 1 ||
        (named !== "" && start.replace(/(?:\s[·|–—-]\s|:\s)$/u, "") === named)
      );
    });
    const rest = shared === undefined ? title : title.slice(shared.length).trim();
    return rest === "" ? title : rest;
  });
}
