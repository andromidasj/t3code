import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { sidebarThreadKey } from "./sidebarHierarchy";
import type { SidebarSpacesState } from "./spaces.logic";
import type { ThreadRuns } from "./spaceWorkflows.logic";
import { threadState, type ThreadRead } from "./threadAskCache";
import type { ThreadAsk } from "./threadAsks.logic";
import { buildSpacesView, resolveSpaceScope, type SpacesGroup } from "./spacesView.logic";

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
const harbour = group("harbour");
const repo = group("repo");
const max = group("max");
const old = group("old", true);
const groups = [chief, harbour, repo, max, old];

function state(overrides: Partial<SidebarSpacesState> = {}): SidebarSpacesState {
  return {
    spaces: [
      {
        id: "home",
        name: "Home",
        icon: "home",
        tint: "indigo",
        projectKeys: [],
      },
      {
        id: "eye",
        name: "Harbour",
        icon: "eye",
        tint: "sky",
        projectKeys: ["key:harbour"],
      },
      {
        id: "work",
        name: "Work",
        icon: "briefcase",
        tint: "emerald",
        projectKeys: ["key:max", "key:repo"],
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

describe("Space membership", () => {
  const ask = { id: "a", question: "?", reason: null, choices: [], messageId: "m", since: 1 };

  it("lists a lane's ask in its launcher's Space, in its own when that has none, and no side chat", () => {
    const lane = thread("lane", "repo", { delegatedFrom: "parent", bot: true });
    const asks = new Map([[key(lane), [ask]]]);
    const needing = (root: Thread, waits: Thread) => {
      const { stats, inbox } = view([root, waits], {
        state: state({ activeSpaceId: "work" }),
        asks,
      });
      return [stats.get("home")?.needsCount, stats.get("work")?.needsCount, inbox.laneKeys.size];
    };
    const parent = thread("parent", "chief");
    expect(needing(parent, lane)).toEqual([1, 0, 0]);
    // The launcher's project is archived.
    expect(needing(thread("parent", "old"), lane)).toEqual([0, 1, 1]);
    const side = thread("side", "repo", { approval: true });
    const chat = { ...side, lineage: { ...side.lineage, sideChat: true } };
    expect(needing(parent, chat)).toEqual([0, 0, 0]);
  });

  it("keeps an archived project's open threads in the Space the project was in", () => {
    const own = thread("own", "old", { approval: true });
    const filed = state();
    const spaces = filed.spaces.map((space) =>
      space.id === "work" ? { ...space, projectKeys: [...space.projectKeys, "key:old"] } : space,
    );
    const shown = (activeSpaceId: string, saved = filed.spaces) => {
      const { stats, inbox, projects } = view([own], {
        state: state({ activeSpaceId, spaces: saved }),
      });
      const listed = inbox.archivedProjectKeys.has(key(own));
      const picked = [...projects.groupsBySpace.values()].flat().map((entry) => entry.projectKey);
      return [stats.get(activeSpaceId)?.needsCount, listed, picked.includes("key:old")];
    };
    expect(shown("home")).toEqual([1, true, false]);
    expect(shown("work")).toEqual([0, false, false]);
    expect(shown("home", spaces)).toEqual([0, false, false]);
    expect(shown("work", spaces)).toEqual([1, true, false]);
  });

  it("shows a grouped lane's ask in its launcher's Space when its own project has none", () => {
    const parent = thread("parent", "chief");
    const shown = (lane: Thread) => {
      const { shownSpace, stats, inbox } = buildSpacesView({
        state: state(),
        groups,
        threads: [parent, lane],
        routeThreadKey: key(lane),
        routeChanged: true,
        routeDraftProject: null,
        now: NOW,
        localLastVisitedAt: {},
        asks: new Map([[key(lane), [ask]]]),
        workLaunchers: new Map([[key(lane), key(parent)]]),
      });
      return [shownSpace.id, stats.get("home")?.needsCount, inbox.laneKeys.has(key(lane))];
    };
    const group = { id: "g", name: "G" };
    const grouped = { ...thread("lane", "old", { bot: true }), group };
    expect(shown(grouped)).toEqual(["home", 1, true]);
    expect(shown({ ...thread("lane", "repo", { bot: true }), group })).toEqual(["work", 0, true]);
    // One of two questions answered, or pinned.
    expect(shown({ ...grouped, latestUserAuthoredMessageAt: NOW })).toEqual(["home", 1, true]);
    expect(shown({ ...grouped, pinnedAt: NOW })).toEqual(["home", 1, true]);
  });

  describe("a thread that waits for its work", () => {
    const REPLIED = "2026-11-25T10:00:00.000Z";
    const LATER = "2026-11-25T11:00:00.000Z";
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
      waits: [],
    };
    const inboxOf = (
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
        readonly marks?: ThreadRead["waits"];
        readonly now?: string;
      },
    ) => {
      const threads = [entry, ...(input.others ?? [])];
      const { inbox } = buildSpacesView({
        state: state(),
        groups,
        threads,
        routeThreadKey: null,
        routeChanged: false,
        routeDraftProject: null,
        now: input.now ?? NOW,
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
                waits: read === entry ? (input.marks ?? []) : [],
              },
            ]),
          ),
        },
      });
      return inbox;
    };
    const waits = (...[entry, input]: Parameters<typeof inboxOf>) =>
      inboxOf(entry, input).waitingKeys.has(key(entry));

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
      expect(waits({ ...parent, pendingGuestMessageCount: 1 }, { runs })).toBe(false);
      expect(waits({ ...parent, pendingSubagentRequest: "approval" }, { runs })).toBe(false);
      expect(waits({ ...parent, snoozedAt: REPLIED, snoozedUntil: LATER }, { runs })).toBe(false);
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

    describe("outside the app", () => {
      const MARKED = Date.parse(REPLIED);
      const mark = { id: "review", what: "Robin", since: MARKED, at: MARKED };
      const marks = [mark];
      const FRIDAY = "2026-11-27";
      const SATURDAY = "2026-11-28T15:00:00.000Z";
      const waitsOf = (...[entry, input]: Parameters<typeof inboxOf>) =>
        inboxOf(entry, input).waits.get(key(entry));

      it("waits once read, to the end of its second working day or the one it names", () => {
        const wait = { id: "mark:review", what: "Robin", since: MARKED, checkBy: FRIDAY };
        expect(waitsOf(parent, { marks })).toEqual({ waits: [wait], past: false });
        expect(waitsOf(parent, { marks, now: "2026-11-27T20:00:00.000Z" })?.past).toBe(false);
        expect(waitsOf(parent, { marks, now: SATURDAY })?.past).toBe(true);
        // Marked again on that Friday, it has until Tuesday.
        const again = [{ ...mark, at: Date.parse("2026-11-27T15:00:00.000Z") }];
        expect(waitsOf(parent, { marks: again })?.waits[0].checkBy).toBe("2026-12-01");
        const later = { ...mark, id: "dns", until: "2026-12-09" };
        const unreal = { ...mark, id: "typo", until: "2026-02-31" };
        const all = waitsOf(parent, { marks: [later, unreal], now: SATURDAY });
        expect(all?.waits.map(({ checkBy }) => checkBy)).toEqual([FRIDAY, "2026-12-09"]);
        expect(all?.past).toBe(true);
        expect(waitsOf(parent, { marks: [later], now: SATURDAY })?.past).toBe(false);
      });

      it("is no wait while the thread has anything for the user, or works", () => {
        expect(waitsOf({ ...parent, lastVisitedAt: null }, { marks })).toBeUndefined();
        expect(waitsOf(ran(parent, { completedAt: LATER }), { marks })).toBeUndefined();
        expect(waitsOf(ran(parent, { status: "failed" }), { marks })).toBeUndefined();
        expect(waitsOf(ran(parent, { status: "running" }), { marks })).toBeUndefined();
        expect(waitsOf({ ...parent, hasPendingApprovals: true }, { marks })).toBeUndefined();
        expect(waitsOf(parent, { marks, unread: true })).toBeUndefined();
        const asks = new Map([[key(parent), [ask]]]);
        expect(waitsOf(parent, { marks, asks })).toBeUndefined();
        // Its own work goes first, and what that left for the user too.
        expect(waitsOf(parent, { marks, runs: moving })).toBeUndefined();
        expect(waits(parent, { marks, runs: moving })).toBe(true);
        const paused = { ...moving, moving: false, waiting: true };
        expect(waitsOf(parent, { marks, runs: paused })).toBeUndefined();
        const subagent = { taskId: "s", kind: "subagent" as const };
        const busy = { ...parent, pendingBackgroundTasks: [subagent] };
        expect(waitsOf(busy, { marks })).toBeUndefined();
        expect(waitsOf(parent, { marks, offline: true })).toBeDefined();
      });

      it("waits for a pull request it watches, its checks still running or done", () => {
        const watching = (state: "open" | "merged", checks: boolean, watcher = parent): Thread => {
          const link = {
            host: "github.com",
            repository: "o/r",
            number: 7,
            source: "agent",
            snapshot: { state },
            watch: { startedAt: "2026-11-23T10:00:00.000Z" },
          } as unknown as Thread["pullRequests"][number];
          const task = {
            taskId: "pull-request-watch:github.com/o/r#7",
            kind: "monitor" as const,
            ...(checks ? { awaited: true as const } : {}),
          };
          return { ...watcher, pullRequests: [link], pendingBackgroundTasks: [task] };
        };
        const wait = {
          id: "pull-request-watch:github.com/o/r#7",
          what: "PR #7",
          since: Date.parse("2026-11-23T10:00:00.000Z"),
          // Two days from its latest reply, as a watch has none of its own.
          checkBy: FRIDAY,
        };
        expect(waitsOf(watching("open", true), {})?.waits).toEqual([wait]);
        expect(waitsOf(watching("open", false), {})?.waits).toEqual([wait]);
        // Merged, it holds the thread at work until its bot is told.
        expect(waitsOf(watching("merged", true), {})).toBeUndefined();
        // So it is for the one that launched the watcher, whose own marks count on.
        const lane = watching("open", true, ran(thread("lane", "repo", { bot: true })));
        const launched = { launched: true, others: [lane], worksFor: "parent" };
        expect(waits(parent, launched)).toBe(false);
        expect(waitsOf(parent, launched)).toEqual({ waits: [wait], past: false });
        const due = [{ ...mark, until: "2026-11-24" }];
        expect(waitsOf(parent, { ...launched, marks: due })?.past).toBe(true);
        const mine = {
          ...watching("open", true),
          lastVisitedAt: "2026-11-25T09:00:00.000Z",
          latestUserAuthoredMessageAt: REPLIED,
        };
        expect(inboxOf(mine, {}).needs.get(key(mine))?.kind).toBe("reply");
      });

      it("shows the run that only waits as what its thread waits for", () => {
        const run = { id: "run:w", what: "The launch date", since: MARKED };
        const runs = { ...moving, moving: false, waits: [run] };
        expect(waitsOf(parent, { runs })?.waits).toEqual([{ ...run, checkBy: FRIDAY }]);
      });
    });
  });

  it("groups open projects by Space, with unlisted ones in the default", () => {
    const result = view([]);
    const names = (id: string) =>
      result.projects.groupsBySpace.get(id)?.map((entry) => entry.displayName);
    expect(names("home")).toEqual(["chief"]);
    expect(names("eye")).toEqual(["harbour"]);
    expect(names("work")).toEqual(["repo", "max"]);
    expect(result.stats.get("work")?.projectCount).toBe(2);
  });

  it("lists a delegated lane in its own project's Space and its bot's", () => {
    const main = thread("harbour main", "harbour");
    const lane = thread("lane", "repo", { delegatedFrom: "harbour main" });
    const result = view([main, lane]);
    expect(result.spaceIdsByThreadKey.get(key(lane))).toEqual(["work", "eye"]);
    expect(result.spaceIdsByThreadKey.get(key(main))).toEqual(["eye"]);
  });
});

describe("following the route", () => {
  const main = thread("harbour main", "harbour");
  const lane = thread("lane", "repo", { delegatedFrom: "harbour main" });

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

describe("cross-Space badges", () => {
  it("counts what needs the user, a lane's failure and a bot's report no more than its work", () => {
    const waiting = thread("ask", "max", { approval: true });
    const reply = thread("reply", "harbour", { unread: true });
    const read = thread("read", "harbour");
    const lane = thread("lane", "repo", { delegatedFrom: "reply", run: "failed", bot: true });
    const report = thread("report", "chief", { unread: true, bot: true });
    const { stats } = view([waiting, reply, read, lane, report]);
    expect(stats.get("work")?.needsCount).toBe(1);
    expect(stats.get("eye")?.needsCount).toBe(1);
    expect(stats.get("home")?.needsCount).toBe(0);
  });

  it("places threads across environments through delegatedFrom", () => {
    const main = thread("harbour main", "harbour");
    const remote = {
      ...thread("remote lane", "elsewhere", { environmentId: dev }),
      delegatedFrom: {
        environmentId: bots,
        threadId: ThreadId.make("harbour main"),
        title: "main",
      },
    };
    const result = view([main, remote]);
    expect(result.spaceIdsByThreadKey.get(key(remote))).toEqual(["eye"]);
  });
});

describe("resolveSpaceScope", () => {
  const scope = (activeSpaceId: string) => resolveSpaceScope(state({ activeSpaceId }), groups);

  it("holds the Space's projects, and in the default one those no Space lists", () => {
    const eye = scope("eye");
    expect(eye).toMatchObject({ space: { id: "eye" }, isDefault: false });
    expect([...eye!.projectKeys]).toEqual(["bots:harbour"]);
    const home = scope("home");
    expect(home?.isDefault).toBe(true);
    expect(home?.projectKeys.has("bots:chief")).toBe(true);
  });

  it("narrows nothing with a single Space", () => {
    const none = { spaces: [], defaultSpaceId: null, activeSpaceId: null };
    expect(resolveSpaceScope(none, groups)).toBeNull();
  });
});
