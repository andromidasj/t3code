import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { BoardProjectInput } from "./board.logic";
import type { BoardDesk } from "./boardData";
import { crewRequestPlace, crewRequests } from "./crewRequests.logic";
import type { InboxItemEntry } from "./inbox.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { resolveHub } from "./workstreamHub.logic";
import { resolveOwnership, type LaneOwners } from "./workstreamOwners.logic";
import {
  buildWorkstreams,
  countNeeds,
  isFoldedOneOff,
  pullRequestVerdict,
  rollUpPullRequests,
  searchWorkstreams,
  trimSharedPrefix,
  type WorkRules,
} from "./workstreams.logic";

const NOW = "2026-12-28T12:00:00.000Z";
const utc = (minutesAgo: number) => DateTime.makeUnsafe(Date.parse(NOW) - minutesAgo * 60_000);
const iso = (minutesAgo: number) => new Date(Date.parse(NOW) - minutesAgo * 60_000).toISOString();
const HERE = EnvironmentId.make("here");
const THERE = EnvironmentId.make("there");
const instance = ProviderInstanceId.make("claude");
const key = sidebarThreadKey;

type Fields = Partial<OrchestrationV2ThreadShell>;

function agents(id: string, fields: Fields = {}, environmentId = HERE): EnvironmentThreadShell {
  const threadId = ThreadId.make(id);
  return presentThreadShell(environmentId, {
    id: threadId,
    projectId: ProjectId.make("repo"),
    title: id,
    providerInstanceId: instance,
    modelSelection: { instanceId: instance, model: "claude-opus" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "agent",
    creationSource: "mcp",
    latestRunId: RunId.make(`${id}-run`),
    latestRunRequestedAt: utc(30),
    latestRunStartedAt: utc(30),
    latestRunCompletedAt: utc(20),
    activeRunId: null,
    activityRunStatus: null,
    status: "completed",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: utc(30),
    latestUserAuthoredMessageAt: null,
    lastVisitedAt: utc(10),
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: utc(60),
    updatedAt: utc(20),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...fields,
  });
}

const mine = (id: string, fields: Fields = {}, environmentId = HERE) =>
  agents(
    id,
    { createdBy: "user", creationSource: "web", latestUserAuthoredMessageAt: utc(30), ...fields },
    environmentId,
  );
const WORKING: Fields = {
  status: "running",
  activeRunId: RunId.make("active"),
  activityRunStatus: "running",
  latestRunCompletedAt: null,
};
const FAILED: Fields = { status: "failed" };
const ASKS: Fields = {
  status: "waiting",
  latestRunCompletedAt: null,
  pendingRuntimeRequest: {
    id: RuntimeRequestId.make("request"),
    kind: "command",
    createdAt: utc(5),
    blocking: true,
  },
};
const SETTLED: Fields = { settledOverride: "settled", settledAt: utc(5) };

const rules: WorkRules = {
  now: NOW,
  localLastVisitedAt: {},
  connected: new Set([HERE, THERE]),
};

function build(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: {
    readonly under?: ReadonlyArray<readonly [EnvironmentThreadShell, EnvironmentThreadShell]>;
    readonly unowned?: ReadonlyArray<EnvironmentThreadShell>;
    readonly placing?: ReadonlyArray<EnvironmentThreadShell>;
    readonly asks?: ReadonlyArray<InboxItemEntry>;
    readonly waiting?: ReadonlyArray<EnvironmentThreadShell>;
    readonly rules?: Partial<WorkRules>;
    readonly inSpace?: (key: string) => boolean;
  } = {},
) {
  const owners: LaneOwners = new Map([
    ...(options.under ?? []).map(
      ([lane, owner]) => [key(lane), { key: key(owner), title: null }] as const,
    ),
    ...(options.unowned ?? []).map((lane) => [key(lane), null] as const),
  ]);
  return buildWorkstreams({
    threads,
    ownership: resolveOwnership(threads, owners),
    rules: { ...rules, ...options.rules },
    inSpace: options.inSpace ?? (() => true),
    asks: options.asks ?? [],
    waiting: options.waiting ?? [],
    askThreadKey: (entry) => entry.key.split("|")[1] ?? null,
    placing: new Set((options.placing ?? []).map(key)),
  });
}

const ask = (id: string, about: EnvironmentThreadShell | null, when = "anytime") =>
  ({
    kind: "item",
    key: about === null ? id : `${id}|${key(about)}`,
    row: { item: { when, startsAt: null, labels: [] } },
  }) as unknown as InboxItemEntry;

const pullRequest = (
  number: number,
  fields: Partial<NonNullable<ThreadPullRequestLink["snapshot"]>> = {},
  link: Partial<ThreadPullRequestLink> = {},
): ThreadPullRequestLink => ({
  host: "github.com",
  repository: "example/survey",
  number,
  url: `https://github.com/example/survey/pull/${number}`,
  source: "created",
  linkedAt: iso(50),
  stack: null,
  snapshot: {
    state: "open",
    title: `Change ${number}`,
    headBranch: "feature",
    baseBranch: "main",
    isDraft: false,
    updatedAt: iso(20),
    syncedAt: iso(20),
    ...fields,
  },
  ...link,
});

describe("buildWorkstreams", () => {
  it("rolls a hub's crew on both machines into one effort, most pressing first", () => {
    const hub = mine("hub");
    const crew = [
      agents("done"),
      agents("works", WORKING, THERE),
      agents("fails", FAILED, THERE),
      agents("asks", ASKS),
    ];
    const model = build([hub, ...crew], { under: crew.map((lane) => [lane, hub] as const) });
    expect(model.efforts).toHaveLength(1);
    const [effort] = model.efforts;
    expect(effort!.state).toBe("needs");
    expect(effort!.crew.map((member) => [member.thread.id, member.state])).toEqual([
      ["asks", "needs"],
      ["fails", "failed"],
      ["works", "working"],
      ["done", "done"],
    ]);
    expect(effort!.counts).toEqual({ needs: 1, failed: 1, working: 1, waiting: 0, done: 2 });
    expect(countNeeds(model)).toBe(1);
  });

  it("sorts efforts by state and lists quiet threads with nothing under them as one-offs", () => {
    const [a, b, c, alone] = [mine("a"), mine("b"), mine("c"), mine("alone")];
    const [works, fails, asks] = [agents("w", WORKING), agents("f", FAILED), agents("q", ASKS)];
    const model = build([a, b, c, alone, works, fails, asks], {
      under: [
        [works, a],
        [fails, b],
        [asks, c],
      ],
    });
    expect(model.efforts.map((effort) => effort.thread.id)).toEqual(["c", "b", "a"]);
    expect(model.oneOffs.map((effort) => effort.thread.id)).toEqual(["alone"]);
  });

  it("never folds a single thread that needs the user among the one-offs", () => {
    expect(build([mine("asks", ASKS)]).efforts.map((effort) => effort.state)).toEqual(["needs"]);
  });

  it("keeps a settled parent while something under it isn't finished, and drops it after", () => {
    const hub = mine("hub", SETTLED);
    const listed = (fields: Fields) => {
      const lane = agents("lane", fields);
      return build([hub, lane], { under: [[lane, hub]] }).efforts.length;
    };
    expect(listed(FAILED)).toBe(1);
    expect(listed(ASKS)).toBe(1);
    expect(listed({})).toBe(0);
    expect(listed({ ...FAILED, ...SETTLED })).toBe(0);
  });

  it("keeps a failure after it is opened, until the thread runs again or is settled", () => {
    const seen: Fields = { ...FAILED, lastVisitedAt: utc(1) };
    const [hub, lane] = [mine("hub"), agents("lane", seen)];
    const model = build([hub, lane, mine("solo", seen)], { under: [[lane, hub]] });
    expect(model.efforts.map((effort) => effort.state)).toEqual(["failed", "failed"]);
    expect(build([mine("solo", { ...seen, ...SETTLED })]).efforts).toEqual([]);
  });

  it("keeps a snoozed thread listed while it asks the user something itself", () => {
    const snoozed: Fields = { snoozedUntil: utc(-600), snoozedAt: utc(5) };
    expect(build([mine("hub", { ...snoozed, ...ASKS })]).efforts).toHaveLength(1);
  });

  it("lists what waits on the user outside every effort, once", () => {
    const [hub, side] = [mine("hub", ASKS), mine("side", ASKS)];
    const model = build([hub], { waiting: [hub, side] });
    expect(model.looseThreads.map(({ thread }) => thread.id)).toEqual(["side"]);
    expect(countNeeds(model)).toBe(2);
    expect(searchWorkstreams(model, "side", () => "").looseThreads).toHaveLength(1);
    expect(searchWorkstreams(model, "hub", () => "").looseThreads).toEqual([]);
  });

  it("groups agents' threads nothing names a launcher for, and only counts those being read", () => {
    const [stray, fails] = [agents("stray"), agents("fails", FAILED)];
    const [reading, unreadable] = [agents("reading"), agents("unreadable", ASKS, THERE)];
    const model = build([stray, fails, reading, unreadable], {
      unowned: [stray, fails],
      placing: [reading],
    });
    expect(model.efforts).toEqual([]);
    expect(model.unlinked.map((group) => group.streams.map((entry) => entry.thread.id))).toEqual([
      ["unreadable"],
      ["fails", "stray"],
    ]);
    expect(model.placing).toBe(1);
    expect(countNeeds(model)).toBe(1);
  });

  it("lists an agent's thread that can't wait while its launcher is still being read", () => {
    const [parent, lane] = [agents("parent"), agents("lane", ASKS)];
    const placing = [parent];
    expect(build([parent, lane], { placing, under: [[lane, parent]] }).unlinked).toHaveLength(1);
    expect(build([parent], { placing }).unlinked).toEqual([]);
  });

  it("makes an agent's thread the user wrote in an effort when nothing launched it", () => {
    const thread = agents("report", { latestUserAuthoredMessageAt: utc(25) });
    expect(build([thread], { unowned: [thread] }).oneOffs).toHaveLength(1);
  });

  it("reads a run on a machine that went away as waiting, and still says a lane there failed", () => {
    const hub = mine("hub");
    const [works, fails] = [agents("w", WORKING, THERE), agents("f", FAILED, THERE)];
    const [effort] = build([hub, works, fails], {
      under: [
        [works, hub],
        [fails, hub],
      ],
      rules: { connected: new Set([HERE]) },
    }).efforts;
    expect(effort!.crew.map((member) => [member.state, member.offline])).toEqual([
      ["failed", true],
      ["waiting", true],
    ]);
  });

  it("ties an ask to the effort of the thread it is about, and leaves the rest loose", () => {
    const hub = mine("hub");
    const lane = agents("lane");
    const stray = agents("stray");
    const elsewhere = mine("elsewhere");
    const asks = [
      ask("tied", lane),
      ask("desk", null),
      ask("strays", stray),
      ask("far", elsewhere),
    ];
    const model = build([hub, lane, stray, elsewhere], {
      under: [[lane, hub]],
      unowned: [stray],
      asks,
      inSpace: (root) => root !== key(elsewhere),
    });
    expect(model.efforts.map((effort) => effort.asks)).toEqual([[asks[0]]]);
    expect(model.looseAsks).toEqual(asks.slice(1));
  });

  it("counts a finished thread the user hasn't opened since as unread", () => {
    const hub = mine("hub", { lastVisitedAt: utc(25) });
    const lane = agents("lane", { lastVisitedAt: utc(25) });
    const [effort] = build([hub, lane], { under: [[lane, hub]] }).efforts;
    expect([effort!.unread, effort!.crew[0]!.unread]).toEqual([true, false]);
  });
});

describe("searchWorkstreams", () => {
  it("finds a lane by its own title with the effort it runs under", () => {
    const [hub, other] = [mine("Reader survey"), mine("Boat")];
    const [cover, proof] = [agents("cover", FAILED, THERE), agents("proof")];
    const model = build([hub, other, cover, proof], {
      under: [
        [cover, hub],
        [proof, hub],
      ],
    });
    const found = searchWorkstreams(model, " COVER ", () => "");
    expect(found.efforts.map((effort) => effort.crew.map((member) => member.thread.id))).toEqual([
      ["cover"],
    ]);
    expect(found.oneOffs).toEqual([]);
    expect(found.efforts[0]).toMatchObject({ state: "failed", counts: { failed: 1, done: 1 } });
    // What doesn't match isn't counted, so nothing says "failed" with no failure in sight.
    expect(searchWorkstreams(model, "proof", () => "").efforts[0]).toMatchObject({
      state: "done",
      counts: { failed: 0, done: 2 },
    });
    expect(searchWorkstreams(model, "reader", () => "").efforts[0]!.crew).toHaveLength(2);
  });
});

describe("isFoldedOneOff", () => {
  it("folds a finished, read thread after two quiet hours, never a pinned or unread one", () => {
    const old: Fields = {
      createdAt: utc(400),
      latestRunRequestedAt: utc(300),
      latestRunStartedAt: utc(300),
      latestRunCompletedAt: utc(290),
      lastVisitedAt: utc(280),
    };
    const folds = (fields: Fields) => isFoldedOneOff(build([mine("t", fields)]).oneOffs[0]!, rules);
    expect(folds(old)).toBe(true);
    expect(folds({ ...old, lastVisitedAt: utc(10) })).toBe(false);
    expect(folds({ ...old, lastVisitedAt: utc(295) })).toBe(false);
    expect(folds({ ...old, pinnedAt: utc(200) })).toBe(false);
  });
});

describe("pull requests", () => {
  it("lists one that several threads link once, on its author, with the freshest state", () => {
    const review = agents("review", {
      pullRequests: [
        pullRequest(4, { checksState: "failing", syncedAt: iso(1) }, { reviewTarget: true }),
      ],
    });
    const author = agents("author", {
      pullRequests: [
        pullRequest(4, { checksState: "passing" }, { repository: "Example/Survey" }),
        pullRequest(2, { state: "merged" }),
        pullRequest(9),
      ],
    });
    const rolled = rollUpPullRequests([review, author]);
    expect(rolled.map((entry) => [entry.link.number, entry.thread.id])).toEqual([
      [9, "author"],
      [4, "author"],
      [2, "author"],
    ]);
    expect(pullRequestVerdict(rolled[1]!.link)).toBe("failing");
  });

  it("says what one waits on, the most pressing first", () => {
    const verdict = (fields: Parameters<typeof pullRequest>[1]) =>
      pullRequestVerdict(pullRequest(1, fields));
    expect(verdict({ checksState: "failing", mergeability: "conflicting" })).toBe("failing");
    expect(verdict({ checksState: "passing", mergeability: "conflicting" })).toBe("conflicts");
    expect(verdict({ checksState: "pending", reviewDecision: "approved" })).toBe("running");
    expect(verdict({ checksState: "passing", reviewDecision: "approved" })).toBe("ready");
    expect(verdict({ checksState: "passing" })).toBe("passing");
    expect(verdict({ state: "merged", checksState: "failing" })).toBe("merged");
    expect(pullRequestVerdict(pullRequest(1, {}, { snapshot: null }))).toBe("unknown");
  });
});

describe("trimSharedPrefix", () => {
  it("drops a start two titles share, or the effort's own name, at a break in the words", () => {
    expect(trimSharedPrefix(["Survey: cover", "Survey: proof", "Boat"])).toEqual([
      "cover",
      "proof",
      "Boat",
    ]);
    expect(trimSharedPrefix(["Reader survey · cover 📚"], "Reader survey")).toEqual(["cover 📚"]);
  });

  it("leaves a lone start, a shared word and a bare prefix alone", () => {
    expect(trimSharedPrefix(["Review: totals", "Move bookings"])).toEqual([
      "Review: totals",
      "Move bookings",
    ]);
    expect(trimSharedPrefix(["Survey cover", "Survey proof"])).toEqual([
      "Survey cover",
      "Survey proof",
    ]);
  });
});

it("leaves out a pull request the user unlinked", () => {
  const unlinked = pullRequest(7, {}, { source: "stack-dismissed" });
  expect(rollUpPullRequests([mine("hub", { pullRequests: [unlinked] })])).toEqual([]);
});

describe("crewRequests", () => {
  const asks = (id: string, minutesAgo: number, environmentId = HERE) =>
    agents(
      id,
      {
        ...ASKS,
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make(`${id}-request`),
          kind: "command",
          createdAt: utc(minutesAgo),
          blocking: true,
        },
      },
      environmentId,
    );
  const older = asks("older", 9);
  const newer = asks("newer", 3, THERE);
  const names = (list: ReturnType<typeof crewRequests>) => list.map((entry) => entry.thread.id);

  it("lists what waits oldest first, once per thread, over machines", () => {
    expect(names(crewRequests([newer, older, agents("calm"), older]))).toEqual(["older", "newer"]);
  });

  it("stays on its request while others come, and takes the next one's place once answered", () => {
    const first = crewRequests([newer]);
    const shown = crewRequestPlace(first, { id: null, index: 0 });
    expect(shown).toEqual({ id: first[0]!.id, index: 0 });

    const joined = crewRequests([newer, older]);
    const moved = crewRequestPlace(joined, shown);
    expect(moved).toEqual({ id: shown.id, index: 1 });

    expect(crewRequestPlace(crewRequests([older]), moved)).toEqual({
      id: joined[0]!.id,
      index: 0,
    });
    expect(crewRequestPlace([], moved)).toEqual({ id: null, index: 0 });
  });
});

describe("resolveHub", () => {
  const project = (id: string, workspaceRoot: string) =>
    ({ id, environmentId: HERE, title: id, workspaceRoot }) as BoardProjectInput;
  const desk = (slug: string) =>
    ({ slug, name: slug, items: [], environmentId: null }) as unknown as BoardDesk;
  const hub = project("hub", "/work/survey-desk");
  const repo = project("repo", "/work/survey");

  it("takes the desk's project over an earlier pick when exactly one matches", () => {
    expect(resolveHub([hub, repo], [desk("survey-desk")], `${HERE}:repo`)).toEqual({
      project: hub,
      by: "desk",
    });
  });

  it("asks rather than guess among several, and then remembers the pick", () => {
    const twin = project("twin", "/other/survey-desk");
    const several = [hub, twin, repo];
    expect(resolveHub(several, [desk("survey-desk")], undefined)).toBeNull();
    expect(resolveHub(several, [desk("survey-desk")], `${HERE}:twin`)).toEqual({
      project: twin,
      by: "user",
    });
    expect(resolveHub([hub, repo], [], `${HERE}:gone`)).toBeNull();
  });
});
