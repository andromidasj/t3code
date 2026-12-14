import { isStandaloneIssueLink } from "@t3tools/client-runtime/issue-links";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  legacyThreadPullRequestKey,
  threadPullRequestKeyOf,
  visibleThreadPullRequests,
} from "@t3tools/client-runtime/thread-pull-requests";
import { EnvironmentId, ThreadId, type ThreadPullRequestSnapshot } from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { parseUrl } from "@t3tools/shared/url";
import * as Schema from "effect/Schema";

import { boardProjectKey, boardThreadKey, parseBoardThreadHref } from "./board.logic";
import type { BoardDesk, BoardProjectChunk, BoardProjectWaiting } from "./boardData";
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
      const ref = parseBoardThreadHref(plan.thread);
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

    const links = thread.pullRequests;
    const branch = thread.branchPullRequest ?? thread.linkedPullRequest;
    const branchKey = branch && legacyThreadPullRequestKey(branch);
    const linked = visibleThreadPullRequests(links);
    const includeBranch =
      branchKey &&
      !links.some((link) => threadPullRequestKeyOf(link) === threadPullRequestKeyOf(branchKey));
    const visible =
      includeBranch && branch && branchKey
        ? [...linked, { ...branch, ...branchKey, snapshot: null }]
        : linked;

    for (const link of visible) {
      const url = webUrl(link.url);
      if (!url) continue;
      const id = threadPullRequestKeyOf(link);
      const previous = pulls.get(id);
      const owners = previous?.projects ?? new Set<string>();
      if (!settled || link.snapshot?.state === "open") {
        project(key, name);
        owners.add(key);
      }
      // Keep closed snapshots in the index so a stale duplicate never revives a PR.
      if (
        previous?.snapshot &&
        (!link.snapshot ||
          Date.parse(previous.snapshot.syncedAt) >= Date.parse(link.snapshot.syncedAt))
      )
        continue;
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
    .sort(
      (a, b) =>
        (Number(a.plan?.priority) || Infinity) - (Number(b.plan?.priority) || Infinity) ||
        (a.plan?.due || "z").localeCompare(b.plan?.due || "z") ||
        a.name.localeCompare(b.name),
    );
}

export type HomeProjectRow = ReturnType<typeof homeProjects>[number];
