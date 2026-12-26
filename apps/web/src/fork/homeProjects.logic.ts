import { isStandaloneIssueLink } from "@t3tools/client-runtime/issue-links";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  legacyThreadPullRequestKey,
  threadPullRequestKeyOf,
  visibleThreadPullRequests,
} from "@t3tools/client-runtime/thread-pull-requests";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadPullRequestSnapshot } from "@t3tools/contracts/threadPullRequest";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { parseUrl } from "@t3tools/shared/url";
import * as Schema from "effect/Schema";

import { boardProjectKey, boardThreadKey, parseBoardThreadHref } from "./board.logic";
import { boardThreadLinkRef, heldAmong } from "./boardAnswer.logic";
import type {
  BoardDesk,
  BoardProjectChunk,
  BoardProjectPlan,
  BoardProjectWaiting,
} from "./boardData";
import { workCell } from "./boardMap";
import { sidebarThreadKey } from "./sidebarHierarchy";
import {
  indexLineageThreads,
  isForkListedLineage,
  lineageAncestorKeys,
  type LauncherEdges,
} from "./sidebarLineage";

export const checkpoints = ["scope", "build", "qa", "rollout", "analytics"] as const;
type Checkpoint = (typeof checkpoints)[number];

export const HomePlans = Schema.Record(
  Schema.String,
  Schema.Struct({
    priority: Schema.String,
    due: Schema.String,
    next: Schema.String,
    verified: Schema.NullOr(Schema.Array(Schema.Literals(checkpoints))),
  }),
);
export type HomePlan = (typeof HomePlans.Type)[string];

/** A plan a project thread keeps on the Board, with its chunks and what it waits on. */
interface KeptPlan extends HomePlan {
  readonly chunks: readonly BoardProjectChunk[] | null;
  readonly waiting: BoardProjectWaiting | null;
}

const HOUR = 60 * 60 * 1000;

export type WaitLevel = "calm" | "amber" | "red";

/** "45m", "1h 20m", "2d 3h": how long a project has waited. */
export function formatElapsed(ms: number) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return minutes + "m";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h" + (minutes % 60 ? " " + (minutes % 60) + "m" : "");
  return Math.floor(hours / 24) + "d" + (hours % 24 ? " " + (hours % 24) + "h" : "");
}

function localDate(ms: number) {
  const day = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return day.getFullYear() + "-" + pad(day.getMonth() + 1) + "-" + pad(day.getDate());
}

/**
 * Progress through a project's chunks and how its wait looks at `now`. A wait on a project due
 * today (or overdue) turns amber after an hour and red after two, naming the first chunk that
 * can move instead.
 */
export function chunkProgress(
  chunks: readonly BoardProjectChunk[] | null,
  wait: BoardProjectWaiting | null,
  due: string,
  now: number,
) {
  const elapsed = wait ? Math.max(0, now - Date.parse(wait.since)) : 0;
  const pressing = due !== "" && due <= localDate(now);
  const level: WaitLevel =
    !pressing || elapsed < HOUR ? "calm" : elapsed < 2 * HOUR ? "amber" : "red";
  return {
    chunks,
    done: chunks?.filter((chunk) => chunk.state === "done").length ?? 0,
    current: chunks?.filter((chunk) => chunk.state === "active" || chunk.state === "waiting") ?? [],
    waiting: wait && {
      on: wait.on,
      elapsed: formatElapsed(elapsed),
      level,
      switchTo:
        chunks?.find((chunk) => chunk.state === "active" || chunk.state === "todo")?.title ?? null,
    },
  };
}

export function verifiedStage(
  verified: readonly Checkpoint[] | null,
): Checkpoint | "complete" | null {
  if (verified === null) return null;
  return checkpoints.find((step) => !verified.includes(step)) ?? "complete";
}

export interface HomeLink {
  readonly key: string;
  readonly label: string;
  readonly url: string;
  readonly title: string;
  readonly projects: Set<string>;
  readonly snapshot: ThreadPullRequestSnapshot | null;
  boardStatus: string;
}

interface HomeProject {
  readonly key: string;
  readonly name: string;
  readonly threads: EnvironmentThreadShell[];
  readonly prs: HomeLink[];
  readonly tickets: HomeLink[];
  readonly unknownPrs: HomeLink[];
}

function webUrl(raw: string) {
  const url = parseUrl(raw);
  if (!url || url.username || url.password) return null;
  return url.protocol === "https:" || url.protocol === "http:" ? url : null;
}

// Linear team keys repeat across workspaces, and the title slug can change.
function linearRef(url: URL) {
  if (url.host !== "linear.app" || !isStandaloneIssueLink(url.href)) return null;
  const [, workspace, , label] = url.pathname.split("/");
  return label ? { key: workspace + "/" + label, label } : null;
}

/** Work that belongs to no project thread: it still counts in the headline totals. */
const UNFILED = "\u0001unfiled";

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * A desk's projects are the threads pinned beside its main thread, in the main thread's project.
 * Null when no desk names a main thread this client knows, or nothing else is pinned there.
 */
function pinnedProjectThreads(
  threads: readonly EnvironmentThreadShell[],
  desks: readonly BoardDesk[],
) {
  for (const desk of desks) {
    const ref = parseBoardThreadHref(desk.thread ?? "");
    const main =
      ref &&
      threads.find(
        (thread) => thread.environmentId === ref.environmentId && thread.id === ref.threadId,
      );
    if (!main) continue;
    const pinned = threads.filter(
      (thread) =>
        thread !== main &&
        thread.pinnedAt !== null &&
        thread.archivedAt === null &&
        thread.deletedAt === null &&
        thread.environmentId === main.environmentId &&
        thread.projectId === main.projectId,
    );
    if (pinned.length > 0)
      return new Map(pinned.map((thread) => [sidebarThreadKey(thread), thread]));
  }
  return null;
}

/** A thread's pull requests as its PR chip lists them, with its branch's when not linked. */
function threadPullLinks(thread: EnvironmentThreadShell) {
  const links = thread.pullRequests;
  const branch = thread.branchPullRequest ?? thread.linkedPullRequest;
  const branchKey = branch && legacyThreadPullRequestKey(branch);
  const linked = visibleThreadPullRequests(links);
  const includeBranch =
    branchKey &&
    !links.some((link) => threadPullRequestKeyOf(link) === threadPullRequestKeyOf(branchKey));
  return includeBranch && branch && branchKey
    ? [...linked, { ...branch, ...branchKey, snapshot: null }]
    : linked;
}

type PullCopy = Pick<ReturnType<typeof threadPullLinks>[number], "snapshot">;

/** Whether a thread's copy of a pull request replaces another's, so a stale one never revives it. */
const isNewerPullCopy = (copy: PullCopy, held: PullCopy): boolean =>
  !held.snapshot ||
  (copy.snapshot !== null &&
    copy.snapshot !== undefined &&
    Date.parse(copy.snapshot.syncedAt) > Date.parse(held.snapshot.syncedAt));

export function homeProjectLinks(
  threads: readonly EnvironmentThreadShell[],
  desks: readonly BoardDesk[],
  launchers?: LauncherEdges,
) {
  const projects = new Map<string, HomeProject>();
  const pinned = pinnedProjectThreads(threads, desks);
  const lineage = pinned && indexLineageThreads(threads);
  const projectOf = (thread: EnvironmentThreadShell) => {
    const own = sidebarThreadKey(thread);
    const key = pinned!.has(own)
      ? own
      : (lineageAncestorKeys(thread, lineage!, launchers).find((id) => pinned!.has(id)) ?? UNFILED);
    return { key, name: pinned!.get(key)?.title ?? "" };
  };
  // Plans the project threads keep on the Board win over plans typed on this device.
  const boardPlans = new Map<string, KeptPlan>();
  for (const desk of desks) {
    for (const plan of desk.projects ?? []) {
      const ref = parseBoardThreadHref(plan.thread ?? "");
      if (!ref) continue;
      const verified = plan.verified;
      boardPlans.set(
        scopedThreadKey(
          scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId)),
        ),
        {
          priority: plan.priority,
          due: plan.due,
          next: plan.next,
          verified:
            verified === null ? null : checkpoints.filter((step) => verified.includes(step)),
          chunks: plan.chunks,
          waiting: plan.waiting,
        },
      );
    }
  }
  const labelProjects = new Map(
    Array.from(pinned ?? [], ([key, thread]) => [slug(thread.title), key]),
  );
  const threadProjects = new Map<string, string>();
  const pulls = new Map<string, HomeLink>();
  const issues = new Map<string, HomeLink>();

  function project(key: string, name: string) {
    const group: HomeProject = projects.get(key) ?? {
      key,
      name,
      threads: [],
      prs: [],
      unknownPrs: [],
      tickets: [],
    };
    projects.set(key, group);
    return group;
  }

  for (const thread of threads) {
    if (thread.deletedAt || thread.archivedAt || !isForkListedLineage(thread)) continue;
    const base = boardProjectKey(thread.environmentId, thread.projectId);
    const { key, name } = pinned
      ? projectOf(thread)
      : {
          key: thread.group ? base + "\u0000" + thread.group.id : base,
          name: thread.group?.name ?? "",
        };
    const settled = thread.settledOverride === "settled";
    if (!settled) project(key, name).threads.push(thread);
    threadProjects.set(boardThreadKey(thread), key);

    for (const link of threadPullLinks(thread)) {
      const url = webUrl(link.url);
      if (!url) continue;
      const id = threadPullRequestKeyOf(link);
      const previous = pulls.get(id);
      const owners = previous?.projects ?? new Set<string>();
      if (!settled || link.snapshot?.state === "open") {
        project(key, name);
        owners.add(key);
      }
      if (previous !== undefined && !isNewerPullCopy(link, previous)) continue;
      pulls.set(id, {
        key: id,
        label: link.repository + "#" + link.number,
        url: url.href,
        title: link.snapshot?.title ?? thread.title,
        projects: owners,
        snapshot: link.snapshot,
        boardStatus: "",
      });
    }
    if (settled) continue;
    for (const issue of thread.issues ?? []) {
      if (issue.tracker !== "linear") continue;
      const url = webUrl(issue.url);
      const ref = url && linearRef(url);
      if (!ref) continue;
      const owners = issues.get(ref.key)?.projects ?? new Set<string>();
      owners.add(key);
      issues.set(ref.key, {
        ...ref,
        url: issue.url,
        title: issue.title,
        projects: owners,
        snapshot: null,
        boardStatus: "",
      });
    }
  }

  for (const desk of desks) {
    for (const row of desk.rows) {
      const labelled = pinned && row.labels?.map(slug).find((label) => labelProjects.has(label));
      const name =
        workCell(row, "project") ||
        desk.domains.find((domain) => domain.slug === row.domain)?.label ||
        row.domain ||
        desk.name;
      const ref = parseBoardThreadHref(row.url ?? "");
      const owner = ref && threadProjects.get(ref.environmentId + "\u0000" + ref.threadId);
      const key =
        owner ??
        (pinned
          ? labelled
            ? labelProjects.get(labelled)!
            : UNFILED
          : JSON.stringify([desk.slug, name]));
      const status = workCell(row, "status", "state");
      const title =
        workCell(row, "what", "what for", "title", "what it does + started time") || row.id;
      // Skip dependency columns. A reference there needn't be active work on this project.
      const fields = row.cells.filter((_, i) =>
        /^(id|ticket|pr|linear|pull request|what|what for|what it does \+ started time|title)$/i.test(
          row.cols[i]?.trim() ?? "",
        ),
      );
      const urls = new Set(fields.join(" ").match(/https?:\/\/[^\s)>\]]+/g) ?? []);
      if (row.url) urls.add(row.url);
      for (const raw of urls) {
        const url = webUrl(raw);
        if (!url) continue;
        const issue = linearRef(url);
        const pull = issue ? null : sourceControlClients.parseChangeRequestUrl(url.href)?.link;
        if (!issue && !pull) continue;
        const id = issue?.key ?? threadPullRequestKeyOf(pull!);
        const index = issue ? issues : pulls;
        const existing = index.get(id);
        const primary = raw === row.url || urls.size === 1;
        const boardStatus =
          workCell(row, issue ? "ticket status" : "pr status") || (primary ? status : "");
        if (existing) {
          existing.boardStatus ||= boardStatus;
          if (existing.projects.size) continue;
        }
        project(key, pinned?.get(key)?.title ?? name);
        index.set(id, {
          key: id,
          label: issue?.label ?? pull!.repository + "#" + pull!.number,
          url: url.href,
          title,
          projects: new Set([key]),
          snapshot: existing?.snapshot ?? null,
          boardStatus,
        });
      }
    }
  }

  const prs: HomeLink[] = [];
  const unknownPrs: HomeLink[] = [];
  for (const link of pulls.values()) {
    if (!link.projects.size) continue;
    const state = link.snapshot?.state ?? link.boardStatus.toLowerCase();
    if (state === "closed" || state === "merged") continue;
    const active = state === "open" || state === "draft";
    (active ? prs : unknownPrs).push(link);
    for (const key of link.projects) projects.get(key)?.[active ? "prs" : "unknownPrs"].push(link);
  }
  const tickets = [...issues.values()];
  for (const ticket of tickets) {
    for (const key of ticket.projects) projects.get(key)?.tickets.push(ticket);
  }
  const groups = [...projects.values()].filter(
    (entry) =>
      entry.key !== UNFILED &&
      (entry.threads.length || entry.prs.length || entry.unknownPrs.length || entry.tickets.length),
  );
  return { prs, unknownPrs, tickets, projects: groups, boardPlans };
}

export function homeProjects(
  links: ReturnType<typeof homeProjectLinks>,
  projectNames: ReadonlyMap<string, string>,
  plans: typeof HomePlans.Type,
) {
  return links.projects
    .map((project) => {
      const kept = links.boardPlans.get(project.key);
      const plan = kept ?? plans[project.key];
      return {
        ...project,
        name:
          project.name ||
          projectNames.get(project.key) ||
          project.threads[0]?.projectId ||
          project.key,
        plan,
        kept: kept !== undefined,
        chunks: kept?.chunks ?? null,
        waiting: kept?.waiting ?? null,
        stage: verifiedStage(plan?.verified ?? null),
      };
    })
    .sort((a, b) => compareProjectPlans(a.plan, a.name, b.plan, b.name));
}

type PlanOrder = Pick<HomePlan, "priority" | "due"> | undefined;

/** Projects' order: priority (unset last), then the sooner due date (unset last), then name. */
function compareProjectPlans(a: PlanOrder, aName: string, b: PlanOrder, bName: string) {
  return (
    (Number(a?.priority) || Infinity) - (Number(b?.priority) || Infinity) ||
    (a?.due || "z").localeCompare(b?.due || "z") ||
    aName.localeCompare(bName)
  );
}

export type HomeProjectRow = ReturnType<typeof homeProjects>[number];

export type ProjectHealth = "overdue" | "dueSoon" | "waiting" | "stale" | "onTrack";

const DAY = 24 * HOUR;
const DUE_SOON_DAYS = 3;
const STALE_MS = 7 * DAY;

// Building one costs far more than formatting with it, and every project asks on every update.
const zonedDates = new Map<string, Intl.DateTimeFormat>();

/** `ms`'s calendar date (YYYY-MM-DD) in `timeZone`. */
function zonedDate(ms: number, timeZone: string) {
  let format = zonedDates.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    zonedDates.set(timeZone, format);
  }
  return format.format(ms);
}

const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY;

/**
 * A project's health from its entry's facts at `now`, by the calendar of `timeZone` (this Mac's):
 * past due, due within 3 days with work open, waiting, stale (unchanged for 7 days; never without
 * `updatedAt`), else on track.
 */
export function projectHealth(
  plan: Pick<BoardProjectPlan, "due" | "chunks" | "verified" | "waiting" | "updatedAt">,
  now: number,
  timeZone: string,
): ProjectHealth {
  const today = zonedDate(now, timeZone);
  const due = plan.due || null;
  if (due !== null && due < today) return "overdue";
  // Without chunks, its verified checkpoints say whether work is still open.
  const verified = plan.verified;
  const open =
    plan.chunks === null
      ? verified === null ||
        verifiedStage(checkpoints.filter((step) => verified.includes(step))) !== "complete"
      : plan.chunks.some((chunk) => chunk.state !== "done");
  if (due !== null && open && daysBetween(today, due) <= DUE_SOON_DAYS) {
    return "dueSoon";
  }
  if (plan.waiting !== null) return "waiting";
  if (plan.updatedAt !== null && now - Date.parse(plan.updatedAt) > STALE_MS) return "stale";
  return "onTrack";
}

/** A project's steps: its chunks, else its checkpoints, titled by id; none with neither. */
export const projectMilestones = (
  plan: Pick<BoardProjectPlan, "chunks" | "verified">,
): ReadonlyArray<BoardProjectChunk> =>
  plan.chunks ??
  (plan.verified === null
    ? []
    : checkpoints.map((step) => ({
        title: step,
        state: plan.verified?.includes(step) ? "done" : "todo",
        note: "",
      })));

export type ProjectGroup = "inProgress" | "waiting" | "upNext";

const projectGroup = (plan: Pick<BoardProjectPlan, "chunks" | "waiting">): ProjectGroup =>
  plan.waiting !== null
    ? "waiting"
    : plan.chunks?.some((chunk) => chunk.state === "active")
      ? "inProgress"
      : "upNext";

/** Projects' groups in the order the list shows them, each in the order given. */
export const groupProjects = <T extends { readonly project: Pick<BoardProjectEntry, "plan"> }>(
  projects: ReadonlyArray<T>,
): ReadonlyArray<{ readonly id: ProjectGroup; readonly entries: ReadonlyArray<T> }> =>
  (["inProgress", "waiting", "upNext"] as const).map((id) => ({
    id,
    entries: projects.filter((entry) => projectGroup(entry.project.plan) === id),
  }));

/** What a project's pill says: its health, "On track" only once work is under way, else null. */
export function projectPill(...args: Parameters<typeof projectHealth>) {
  const health = projectHealth(...args);
  return health === "onTrack" && projectGroup(args[0]) !== "inProgress" ? null : health;
}

/**
 * Where a Projects search finds a project whose name doesn't say so: its next step, else a
 * milestone, which its card doesn't list.
 */
export function projectSearchHit(
  project: Pick<BoardProjectEntry, "name" | "plan">,
  query: string,
): { readonly kind: "next" } | { readonly kind: "milestone"; readonly title: string } | null {
  const needle = query.trim().toLowerCase();
  const hit = (text: string) => text.toLowerCase().includes(needle);
  if (needle === "" || hit(project.name)) return null;
  if (hit(project.plan.next)) return { kind: "next" };
  const title = project.plan.chunks?.find((chunk) => hit(chunk.title))?.title;
  return title === undefined ? null : { kind: "milestone", title };
}

/** An open pull request of a project's threads, as its card lists it. */
export interface ProjectPullRequest {
  readonly key: string;
  readonly label: string;
  readonly title: string;
  readonly url: string;
  readonly environmentId: string;
  readonly projectId: string;
  readonly host: string;
  readonly repository: string;
  readonly number: number;
}

/** A desk's project as the Inbox's Projects lists it, with the threads it reaches. */
export interface BoardProjectEntry {
  /** Its desk and name (else its thread link). */
  readonly key: string;
  readonly desk: BoardDesk;
  readonly plan: BoardProjectPlan;
  /** The entry's name, else its thread's title; empty with neither. */
  readonly name: string;
  readonly thread: { readonly environmentId: string; readonly threadId: string } | null;
  /** The project thread and every thread under it (scopedThreadKey); empty without a thread. */
  readonly lineage: ReadonlySet<string>;
  readonly prs: ReadonlyArray<ProjectPullRequest>;
}

const NO_LINEAGE: ReadonlySet<string> = new Set();

/**
 * The desks' projects in priority, due and name order. A project with a thread reaches it and
 * the threads under it (as Home's lineage does), and lists their open pull requests; one
 * without has no lineage, so nothing matches it.
 */
export function boardProjectEntries(
  desks: ReadonlyArray<BoardDesk>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  launchers?: LauncherEdges,
): BoardProjectEntry[] {
  const held = heldAmong(threads);
  const plans = desks.flatMap((desk) =>
    (desk.projects ?? []).map((plan) => {
      const ref = boardThreadLinkRef(plan.thread, held);
      return {
        desk,
        plan,
        ref,
        key:
          ref === null
            ? null
            : scopedThreadKey(
                scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId)),
              ),
      };
    }),
  );
  const roots = new Set(plans.flatMap((plan) => (plan.key === null ? [] : [plan.key])));
  const reached = new Map<string, EnvironmentThreadShell[]>();
  if (roots.size > 0) {
    const index = indexLineageThreads(threads);
    for (const thread of threads) {
      if (thread.deletedAt !== null) continue;
      const own = sidebarThreadKey(thread);
      const keys = [own, ...lineageAncestorKeys(thread, index, launchers)];
      for (const key of new Set(keys)) {
        if (roots.has(key)) reached.set(key, [...(reached.get(key) ?? []), thread]);
      }
    }
  }
  const seenKeys = new Set<string>();
  return plans
    .map(({ desk, plan, ref, key }): BoardProjectEntry => {
      const members = key === null ? [] : (reached.get(key) ?? []);
      const root = members.find((thread) => sidebarThreadKey(thread) === key);
      const name = plan.name || root?.title || "";
      let entryKey = `${desk.slug}/${plan.name || plan.thread || ""}`;
      while (seenKeys.has(entryKey)) entryKey += "+";
      seenKeys.add(entryKey);
      // Each thread keeps its own copy of a pull request, so the newest says whether it closed.
      const pulls = new Map<string, ProjectPullRequest & PullCopy>();
      for (const thread of members) {
        if (thread.archivedAt !== null) continue;
        for (const link of threadPullLinks(thread)) {
          const url = webUrl(link.url);
          const id = threadPullRequestKeyOf(link);
          const previous = pulls.get(id);
          if (url === null || (previous !== undefined && !isNewerPullCopy(link, previous)))
            continue;
          pulls.set(id, {
            key: id,
            label: link.repository + "#" + link.number,
            title: link.snapshot?.title ?? thread.title,
            url: url.href,
            environmentId: thread.environmentId,
            projectId: thread.projectId,
            host: link.host,
            repository: link.repository,
            number: link.number,
            snapshot: link.snapshot,
          });
        }
      }
      const prs = [...pulls.values()].filter(
        ({ snapshot }) => snapshot?.state !== "closed" && snapshot?.state !== "merged",
      );
      return {
        key: entryKey,
        desk,
        plan,
        name,
        thread: ref,
        lineage: key === null ? NO_LINEAGE : new Set([key, ...members.map(sidebarThreadKey)]),
        prs,
      };
    })
    .toSorted((a, b) => compareProjectPlans(a.plan, a.name, b.plan, b.name));
}

/** How long a project has waited, in its largest unit: "2d", not "2d 3h". */
export const waitedFor = (waiting: BoardProjectWaiting, now: number): string =>
  formatElapsed(now - Date.parse(waiting.since)).split(" ")[0]!;

/** How many project widgets the sidebar shows for a Space. */
const PROJECT_WIDGETS = 4;

/** The projects the sidebar's widgets show: the pinned ones, else the first by priority. */
export function pickProjectWidgets<
  T extends { readonly project: { readonly plan: Pick<BoardProjectPlan, "pinned"> } },
>(projects: ReadonlyArray<T>): ReadonlyArray<T> {
  const pinned = projects.filter((entry) => entry.project.plan.pinned);
  return (pinned.length > 0 ? pinned : projects).slice(0, PROJECT_WIDGETS);
}

/**
 * A project widget's one line: who it waits on, else its live run, else its active chunk's note,
 * else its next step.
 */
export function projectWidgetLine(
  plan: Pick<BoardProjectPlan, "chunks" | "waiting" | "next">,
  run: string | null,
  now: number,
):
  | { readonly kind: "waiting"; readonly on: string; readonly elapsed: string }
  | { readonly kind: "run" | "note" | "next"; readonly text: string }
  | null {
  if (plan.waiting !== null) {
    return { kind: "waiting", on: plan.waiting.on, elapsed: waitedFor(plan.waiting, now) };
  }
  if (run !== null) return { kind: "run", text: run };
  const note = plan.chunks?.find((chunk) => chunk.state === "active" && chunk.note !== "")?.note;
  if (note !== undefined) return { kind: "note", text: note };
  return plan.next === "" ? null : { kind: "next", text: plan.next };
}
