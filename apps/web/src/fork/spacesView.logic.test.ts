import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { sidebarThreadKey } from "./sidebarHierarchy";
import type { SidebarSpacesState } from "./spaces.logic";
import type { ThreadRuns } from "./spaceWorkflows.logic";
import { threadState } from "./threadAskCache";
import type { ThreadAsk } from "./threadAsks.logic";
import {
  buildSpacesView,
  conciseThreadLabel,
  filterSpaceThreads,
  resolveSpaceScope,
  type SpacesGroup,
} from "./spacesView.logic";

const bots = EnvironmentId.make("bots");
const dev = EnvironmentId.make("dev");
const NOW = "2026-11-25T12:00:00.000Z";

function group(name: string, archived = false): SpacesGroup {
  return {
    projectKey: `key:${name}`,
    displayName: name,
    archived,
    memberProjectRefs: [{ environmentId: bots, projectId: ProjectId.make(name) }],
  };
}

function thread(
  id: string,
  project: string,
  options: {
    readonly environmentId?: EnvironmentId;
    readonly delegatedFrom?: string;
    readonly run?: "running" | "completed" | "failed" | "interrupted";
    readonly approval?: boolean;
    readonly unread?: boolean;
    readonly archived?: boolean;
    readonly title?: string;
    readonly bot?: boolean;
  } = {},
) {
  const base = makeThreadFixture({
    environmentId: options.environmentId ?? bots,
    id: ThreadId.make(id),
    projectId: ProjectId.make(project),
    title: options.title ?? id,
  });
  return {
    ...base,
    archivedAt: options.archived ? "2026-11-20T00:00:00.000Z" : null,
    hasPendingApprovals: options.approval ?? false,
    lastVisitedAt: options.unread ? "2026-11-24T01:00:00.000Z" : null,
    delegatedFrom:
      options.delegatedFrom === undefined
        ? null
        : { environmentId: bots, threadId: ThreadId.make(options.delegatedFrom), title: "parent" },
    latestRun:
      options.run === undefined && !options.unread
        ? null
        : {
            runId: RunId.make(`${id}-run`),
            status: options.run ?? ("completed" as const),
            requestedAt: null,
            startedAt: null,
            completedAt: options.unread ? "2026-11-24T02:00:00.000Z" : null,
            assistantMessageId: null,
          },
    source: { ...base.source, createdBy: options.bot ? ("agent" as const) : ("user" as const) },
  };
}

type Thread = ReturnType<typeof thread>;
const key = (entry: Thread) => sidebarThreadKey(entry);

const chief = group("chief");
const eagle = group("eagle");
const repo = group("repo");
const max = group("max");
const old = group("old", true);
const groups = [chief, eagle, repo, max, old];

function state(overrides: Partial<SidebarSpacesState> = {}): SidebarSpacesState {
  return {
    spaces: [
      {
        id: "home",
        name: "Home",
        icon: "home",
        tint: "indigo",
        projectKeys: [],
        gridThreadKeys: [],
        gridLabels: {},
      },
      {
        id: "eye",
        name: "Eagle Eye",
        icon: "eye",
        tint: "sky",
        projectKeys: ["key:eagle"],
        gridThreadKeys: [],
        gridLabels: {},
      },
      {
        id: "work",
        name: "Work",
        icon: "briefcase",
        tint: "emerald",
        projectKeys: ["key:max", "key:repo"],
        gridThreadKeys: [],
        gridLabels: {},
      },
    ],
    defaultSpaceId: "home",
    activeSpaceId: "home",
    ...overrides,
  };
}

function view(
  threads: Thread[],
  input: {
    readonly state?: SidebarSpacesState;
    readonly routeThreadKey?: string | null;
    readonly routeChanged?: boolean;
    readonly routeDraftProject?: { environmentId: EnvironmentId; projectId: ProjectId } | null;
    readonly asks?: ReadonlyMap<string, readonly ThreadAsk[]>;
  } = {},
) {
  return buildSpacesView({
    state: input.state ?? state(),
    groups,
    threads,
    routeThreadKey: input.routeThreadKey ?? null,
    routeChanged: input.routeChanged ?? false,
    routeDraftProject: input.routeDraftProject ?? null,
    now: NOW,
    localLastVisitedAt: {},
    ...(input.asks ? { asks: input.asks } : {}),
  });
}

const withGrid = (spaceId: string, gridThreadKeys: string[], labels = {}) => {
  const base = state();
  return {
    ...base,
    spaces: base.spaces.map((entry) =>
      entry.id === spaceId ? { ...entry, gridThreadKeys, gridLabels: labels } : entry,
    ),
  };
};

describe("Space membership", () => {
  it("lists a lane's ask in its own Space when its launcher's can't show it, and no side chat", () => {
    const parent = thread("parent", "chief");
    const lane = thread("lane", "repo", { delegatedFrom: "parent", bot: true });
    const ask = { id: "a", question: "?", reason: null, choices: [], messageId: "m", since: 1 };
    const asks = new Map([[key(lane), [ask]]]);
    const base = state({ activeSpaceId: "work" });
    const inboxIn = (ids: readonly string[]) => ({
      ...base,
      spaces: base.spaces.map((space) => ({ ...space, threadsInbox: ids.includes(space.id) })),
    });
    const needing = (ids: readonly string[], root = parent, waits = lane) => {
      const { stats, inbox } = view([root, waits], { state: inboxIn(ids), asks });
      return [stats.get("home")?.needsCount, stats.get("work")?.needsCount, inbox?.laneKeys.size];
    };
    expect(needing(["work"])).toEqual([0, 1, 1]);
    expect(needing(["home", "work"])).toEqual([1, 0, 0]);
    // The launcher's project is archived.
    expect(needing(["home", "work"], thread("parent", "old"))).toEqual([0, 1, 1]);
    const side = thread("side", "repo", { approval: true });
    const chat = { ...side, lineage: { ...side.lineage, sideChat: true } };
    expect(needing(["home", "work"], parent, chat)).toEqual([0, 0, 0]);
  });

  it("keeps a thread hidden by hand elsewhere in the list where threads are the inbox", () => {
    const failed = thread("failed", "chief", { run: "failed" });
    const { inbox } = buildSpacesView({
      state: state({ spaces: state().spaces.map((space) => ({ ...space, threadsInbox: true })) }),
      groups,
      threads: [failed],
      routeThreadKey: null,
      routeChanged: false,
      routeDraftProject: null,
      now: NOW,
      localLastVisitedAt: {},
      placementOverrides: { [key(failed)]: "background" },
    });
    expect(inbox?.needs.get(key(failed))?.kind).toBe("failed");
    expect(inbox?.laneKeys.size).toBe(0);
  });

  describe("a thread that waits for its work", () => {
    const REPLIED = "2026-11-25T10:00:00.000Z";
    const LATER = "2026-11-25T11:00:00.000Z";
    const inboxes = state({
      spaces: state().spaces.map((space) => ({ ...space, threadsInbox: true })),
    });
    const ran = (entry: Thread, over: Partial<NonNullable<Thread["latestRun"]>> = {}): Thread => ({
      ...entry,
      lastVisitedAt: REPLIED,
      latestRun: {
        runId: RunId.make("r"),
        status: "completed",
        requestedAt: null,
        startedAt: null,
        completedAt: REPLIED,
        assistantMessageId: null,
        ...over,
      },
    });
    const parent = ran(thread("parent", "chief"));
    const moving: ThreadRuns = {
      moving: true,
      waiting: false,
      endedAt: 0,
      runIds: new Set(["flow"]),
    };
    const waits = (
      entry: Thread,
      input: {
        readonly runs?: ThreadRuns;
        readonly others?: readonly Thread[];
        readonly launched?: boolean;
        readonly worksFor?: string | null;
        /** Whose message a lane works on, where that isn't `worksFor`. */
        readonly taken?: ReadonlyMap<string, string>;
        readonly asks?: ReadonlyMap<string, readonly ThreadAsk[]>;
        readonly offline?: boolean;
        readonly unread?: boolean;
      },
    ) => {
      const threads = [entry, ...(input.others ?? [])];
      const { inbox } = buildSpacesView({
        state: inboxes,
        groups,
        threads,
        routeThreadKey: null,
        routeChanged: false,
        routeDraftProject: null,
        now: NOW,
        localLastVisitedAt: {},
        ...(input.asks ? { asks: input.asks } : {}),
        workLaunchers: new Map(
          input.launched ? threads.slice(1).map((lane) => [key(lane), key(entry)]) : [],
        ),
        outsideWork: {
          runs: new Map(input.runs ? [[key(entry), input.runs]] : []),
          connected: input.offline ? [] : [bots],
          reads: new Map(
            threads.map((read) => [
              key(read),
              {
                state: input.unread && read === entry ? "older" : threadState(read),
                worksFor:
                  read === entry ? null : (input.taken?.get(key(read)) ?? input.worksFor ?? null),
              },
            ]),
          ),
        },
      });
      return inbox?.waitingKeys.has(key(entry));
    };

    it("leaves the list while its workflow goes on by itself, and is back whenever that can't be told", () => {
      expect(waits(parent, { runs: moving })).toBe(true);
      expect(waits(parent, {})).toBe(false);
      expect(waits(parent, { runs: { ...moving, moving: false } })).toBe(false);
      expect(waits(parent, { runs: { ...moving, waiting: true } })).toBe(false);
      // Another of its runs ended since its reply; one it already replied to is over.
      expect(waits(parent, { runs: { ...moving, endedAt: Date.parse(LATER) } })).toBe(false);
      expect(waits(parent, { runs: { ...moving, endedAt: Date.parse(REPLIED) - 1 } })).toBe(true);
      expect(waits(parent, { runs: moving, offline: true })).toBe(false);
      expect(waits(parent, { runs: moving, unread: true })).toBe(false);
    });

    it("stays listed until its latest reply is opened, and with anything of its own for the user", () => {
      const runs = moving;
      expect(waits({ ...parent, lastVisitedAt: null }, { runs })).toBe(false);
      expect(waits(ran(parent, { completedAt: LATER }), { runs })).toBe(false);
      expect(waits(ran(parent, { status: "failed" }), { runs })).toBe(false);
      expect(waits(ran(parent, { status: "interrupted" }), { runs })).toBe(false);
      expect(waits({ ...parent, hasPendingApprovals: true }, { runs })).toBe(false);
      expect(waits({ ...parent, pinnedAt: REPLIED }, { runs })).toBe(true);
      expect(waits({ ...parent, snoozedAt: REPLIED, snoozedUntil: LATER }, { runs })).toBe(false);
      const ask = { id: "a", question: "?", reason: null, choices: [], messageId: "m", since: 1 };
      expect(waits(parent, { runs, asks: new Map([[key(parent), [ask]]]) })).toBe(false);
    });

    it("is back while an agent in its workflow asks the user something", () => {
      const step = {
        ...thread("step", "chief", { bot: true, approval: true }),
        workflowRun: { environmentId: bots, runId: "flow", workflow: "w", step: "s" },
      };
      expect(waits(parent, { runs: moving, others: [step] })).toBe(false);
      expect(
        waits(parent, { runs: moving, others: [{ ...step, hasPendingApprovals: false }] }),
      ).toBe(true);
    });

    it("waits for a lane it launched only while that works on a message of its own", () => {
      const lane = ran(thread("lane", "repo", { bot: true }), {
        status: "running",
        completedAt: null,
      });
      const launched = { launched: true, others: [lane] };
      expect(waits(parent, { ...launched, worksFor: "parent" })).toBe(true);
      expect(waits(parent, { ...launched, worksFor: "someone else" })).toBe(false);
      expect(waits(parent, launched)).toBe(false);
      expect(waits(parent, { others: [lane], worksFor: "parent" })).toBe(false);
      const with2 = (other: Thread) =>
        waits(parent, { launched: true, worksFor: "parent", others: [lane, other] });
      const second = ran(thread("second", "repo", { bot: true }));
      expect(with2(second)).toBe(true);
      expect(with2(ran(second, { completedAt: LATER }))).toBe(false);
      expect(with2({ ...second, hasPendingApprovals: true })).toBe(false);
      // A lane someone else has at work since hides how the thread's own task in it ended.
      const busy = ran(second, { status: "running", completedAt: null });
      const others = [lane, busy];
      const taken = new Map([[key(busy), "someone else"]]);
      expect(waits(parent, { launched: true, worksFor: "parent", others })).toBe(true);
      expect(waits(parent, { launched: true, worksFor: "parent", others, taken })).toBe(false);
      // Once the user wrote in that one too, what it does for them holds nothing up.
      const theirs = [lane, { ...busy, latestUserAuthoredMessageAt: REPLIED }];
      const shared = { launched: true, worksFor: "parent", others: theirs };
      expect(waits(parent, { ...shared, taken })).toBe(true);
      expect(waits(parent, { ...shared, others: theirs.slice(1) })).toBe(true);
      expect(waits(parent, { ...shared, others: theirs.slice(1), taken })).toBe(false);
    });
  });

  it("groups open projects by Space, with unlisted ones in the default", () => {
    const result = view([]);
    const names = (id: string) =>
      result.projects.groupsBySpace.get(id)?.map((entry) => entry.displayName);
    expect(names("home")).toEqual(["chief"]);
    expect(names("eye")).toEqual(["eagle"]);
    expect(names("work")).toEqual(["repo", "max"]);
    expect(result.stats.get("work")?.projectCount).toBe(2);
  });

  it("lists a delegated lane in its own project's Space and its bot's", () => {
    const main = thread("eagle main", "eagle");
    const lane = thread("lane", "repo", { delegatedFrom: "eagle main" });
    const result = view([main, lane]);
    expect(result.spaceIdsByThreadKey.get(key(lane))).toEqual(["work", "eye"]);
    expect(result.spaceIdsByThreadKey.get(key(main))).toEqual(["eye"]);
  });
});

describe("following the route", () => {
  const main = thread("eagle main", "eagle");
  const lane = thread("lane", "repo", { delegatedFrom: "eagle main" });

  it("opens the Space of a thread the shown Space does not list, only on a route change", () => {
    const opened = view([main], { routeThreadKey: key(main), routeChanged: true });
    expect(opened.routeSpaceId).toBe("eye");
    expect(opened.shownSpace.id).toBe("eye");
    expect(opened.routeOwnerKnown).toBe(true);

    const switchedAway = view([main], { routeThreadKey: key(main), routeChanged: false });
    expect(switchedAway.routeSpaceId).toBeNull();
    expect(switchedAway.shownSpace.id).toBe("home");
  });

  it("stays put when the shown Space lists the thread through its lineage", () => {
    const result = view([main, lane], {
      state: state({ activeSpaceId: "eye" }),
      routeThreadKey: key(lane),
      routeChanged: true,
    });
    expect(result.routeSpaceId).toBeNull();
    expect(result.shownSpace.id).toBe("eye");
  });

  it("follows a draft by its project, and waits on a thread it cannot place yet", () => {
    const draft = view([], {
      routeThreadKey: "bots:draft-thread",
      routeChanged: true,
      routeDraftProject: { environmentId: bots, projectId: ProjectId.make("max") },
    });
    expect(draft.routeSpaceId).toBe("work");
    const unknown = view([], { routeThreadKey: "bots:nope", routeChanged: true });
    expect(unknown.routeSpaceId).toBeNull();
    expect(unknown.routeOwnerKnown).toBe(false);
  });
});

describe("the pinned grid", () => {
  it("shows the shown Space's live pins in order, and leaves out the rest", () => {
    const a = thread("a", "eagle");
    const b = thread("b", "eagle", { archived: true });
    const c = thread("c", "chief");
    const result = view([a, b, c], {
      state: { ...withGrid("eye", [key(c), key(b), key(a), "bots:missing"]), activeSpaceId: "eye" },
    });
    expect(result.tiles.map((tile) => tile.thread.id)).toEqual(["a"]);
    expect([...result.gridThreadKeys]).toEqual([key(a)]);
  });

  it("labels a project's only tile by project, several by thread, and custom labels win", () => {
    const solo = thread("solo", "chief", { title: "Morning brief" });
    const one = thread("one", "eagle", { title: "👉 EER-412 fix the export" });
    const two = thread("two", "eagle", { title: "Review queue" });
    const home = view([solo], { state: withGrid("home", [key(solo)]) });
    expect(home.tiles[0]!.label).toBe("chief");
    const eye = view([one, two], {
      state: {
        ...withGrid("eye", [key(one), key(two)], { [key(two)]: "Queue" }),
        activeSpaceId: "eye",
      },
    });
    expect(eye.tiles.map((tile) => [tile.label, tile.defaultLabel])).toEqual([
      ["EER-412", "EER-412"],
      ["Queue", "Review queue"],
    ]);
    expect(conciseThreadLabel("  👉 Pick a flight")).toBe("Pick a flight");
  });

  it("rolls up its lanes' status, marks unread and the open thread, and filters by Needs me", () => {
    const main = thread("eagle main", "eagle");
    const lane = thread("lane", "repo", { delegatedFrom: "eagle main", approval: true });
    const busy = thread("busy", "eagle", { run: "running" });
    const quiet = thread("quiet", "eagle", { unread: true });
    const gridState = {
      ...withGrid("eye", [key(main), key(busy), key(quiet)]),
      activeSpaceId: "eye",
    };
    const all = view([main, lane, busy, quiet], {
      state: gridState,
      routeThreadKey: key(busy),
    });
    expect(
      all.tiles.map((tile) => [tile.thread.id, tile.status, tile.unread, tile.selected]),
    ).toEqual([
      ["eagle main", "needs", false, false],
      ["busy", "working", false, true],
      ["quiet", "idle", true, false],
    ]);
    expect(all.gridThreadKeys.size).toBe(3);
  });
});

describe("cross-Space badges", () => {
  it("counts threads that need the user and unread threads the user is in, per Space", () => {
    const ask = thread("ask", "max", { approval: true });
    const reply = thread("reply", "eagle", { unread: true });
    const botReply = thread("bot reply", "chief", {
      unread: true,
      bot: true,
      title: "Chief · scheduled jobs",
    });
    const lane = thread("lane", "repo", { delegatedFrom: "reply", run: "failed", bot: true });
    const result = view([ask, reply, botReply, lane]);
    expect(result.stats.get("work")).toMatchObject({ needsCount: 2, unreadCount: 0 });
    expect(result.stats.get("eye")).toMatchObject({ needsCount: 1, unreadCount: 1 });
    expect(result.stats.get("home")).toMatchObject({ needsCount: 0, unreadCount: 0 });
    // A report a bot opened on its own waits on the user until they answer it.
    const digest = thread("digest", "chief", {
      unread: true,
      bot: true,
      title: "Chief · inbox digest · Nov 26",
    });
    expect(view([botReply, digest]).stats.get("home")).toMatchObject({
      needsCount: 1,
      unreadCount: 1,
    });
  });

  it("places threads across environments through delegatedFrom", () => {
    const main = thread("eagle main", "eagle");
    const remote = {
      ...thread("remote lane", "elsewhere", { environmentId: dev }),
      delegatedFrom: { environmentId: bots, threadId: ThreadId.make("eagle main"), title: "main" },
    };
    const result = view([main, remote]);
    expect(result.spaceIdsByThreadKey.get(key(remote))).toEqual(["eye"]);
  });
});

describe("resolveSpaceScope", () => {
  const bot = thread("bot", "eagle", { bot: true });
  const lane = thread("lane", "repo", { delegatedFrom: "bot", bot: true });
  const repoOwn = thread("repo-own", "repo");
  const desk = thread("desk", "chief");
  const misc = thread("misc", "misc");
  const all = [bot, lane, repoOwn, desk, misc];
  const scope = (activeSpaceId: string) =>
    resolveSpaceScope({ state: state({ activeSpaceId }), groups, threads: all });

  it("holds the Space's own threads and the lanes delegated from them", () => {
    const eye = scope("eye");
    expect(eye?.space.id).toBe("eye");
    expect(eye?.isDefault).toBe(false);
    expect([...(eye?.threadKeys ?? [])].toSorted()).toEqual([key(bot), key(lane)].toSorted());
    expect([...(eye?.projectKeys ?? [])]).toEqual(["bots:eagle"]);
  });

  it("lists a repo thread in the Space that holds its project, even with no bot parent", () => {
    const work = scope("work");
    expect(work?.threadKeys.has(key(repoOwn))).toBe(true);
    expect(work?.threadKeys.has(key(lane))).toBe(true);
    expect(filterSpaceThreads(work, all).map((entry) => entry.id)).toEqual(["lane", "repo-own"]);
  });

  it("gives the default Space every project no Space lists", () => {
    const home = scope("home");
    expect(home?.isDefault).toBe(true);
    expect(filterSpaceThreads(home, all).map((entry) => entry.id)).toEqual(["desk"]);
    expect(home?.projectKeys.has("bots:chief")).toBe(true);
  });

  it("narrows nothing with a single Space", () => {
    const single = resolveSpaceScope({
      state: { spaces: [], defaultSpaceId: null, activeSpaceId: null },
      groups,
      threads: all,
    });
    expect(single).toBeNull();
    expect(filterSpaceThreads(single, all)).toBe(all);
  });
});
