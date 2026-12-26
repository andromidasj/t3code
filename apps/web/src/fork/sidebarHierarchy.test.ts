import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { normalizeSidebarFilterPresets, type SidebarFilterPreset } from "./forkSettings";
import { applyHybridThreads } from "./hybridThreads.logic";
import {
  addSidebarFilterPreset,
  findSidebarFilterPreset,
  isProjectScopeMultiSelectClick,
  isBackgroundBotThread,
  isHumanThread,
  isInboxLane,
  isThreadRunning,
  removeSidebarFilterPreset,
  renameSidebarFilterPreset,
  restoreSidebarFilterPreset,
  sidebarThreadKey,
  threadNeedsMe,
  toggledPresetScope,
  toggleThreadPlacementOverride,
  type SidebarHierarchyThread,
  type SidebarPartitionLists,
} from "./sidebarHierarchy";

type Thread = SidebarHierarchyThread;
type RunStatus = NonNullable<Thread["latestRun"]>["status"];

function thread(
  id: string,
  overrides: Partial<Omit<Thread, "latestRun" | "source">> & {
    readonly createdBy?: "user" | "agent" | "system";
    readonly run?: RunStatus;
    /** A lane delegated from another thread, the usual background bot thread. */
    readonly lane?: boolean;
  } = {},
): Thread {
  const { createdBy = "agent", run, lane = false, ...rest } = overrides;
  return {
    environmentId: EnvironmentId.make("env"),
    id: ThreadId.make(id),
    projectId: ProjectId.make("desk"),
    title: id,
    delegatedFrom: lane
      ? { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("parent"), title: "p" }
      : null,
    lineage: { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null },
    workflowRun: null,
    worktreePath: null,
    latestUserAuthoredMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingSubagentRequest: null,
    latestRun:
      run === undefined
        ? null
        : {
            runId: RunId.make(`${id}-run`),
            status: run,
            requestedAt: null,
            startedAt: null,
            completedAt: null,
            assistantMessageId: null,
          },
    source: { createdBy },
    ...rest,
  };
}

const ids = (threads: ReadonlyArray<Thread>) => threads.map((entry) => entry.id as string);

function partition(lists: Partial<SidebarPartitionLists<Thread>>) {
  return {
    pinnedThreads: [],
    activeThreads: [],
    workingThreads: [],
    snoozedThreads: [],
    settledThreads: [],
    visibleThreads: [] as Thread[],
    ...lists,
  };
}

describe("classification", () => {
  it("counts a thread as the user's when they started it, wrote in it or are needed in it", () => {
    expect(isHumanThread(thread("mine", { createdBy: "user" }))).toBe(true);
    expect(
      isHumanThread(thread("replied", { latestUserAuthoredMessageAt: "2026-11-25T00:00:00Z" })),
    ).toBe(true);
    expect(isHumanThread(thread("approval", { hasPendingApprovals: true }))).toBe(true);
    expect(isHumanThread(thread("input", { hasPendingUserInput: true }))).toBe(true);
    expect(isHumanThread(thread("plan", { hasActionableProposedPlan: true }))).toBe(true);
    expect(
      isHumanThread(
        thread("subagent", {
          pendingSubagentRequest: {} as NonNullable<Thread["pendingSubagentRequest"]>,
        }),
      ),
    ).toBe(true);
    expect(isHumanThread(thread("pointer", { title: "  👉 Pick a flight" }))).toBe(true);
  });

  it("nests bots' background lanes the user never wrote in under their parent", () => {
    const parent = ThreadId.make("parent");
    expect(isBackgroundBotThread(thread("delegated", { lane: true }))).toBe(true);
    expect(isBackgroundBotThread(thread("system", { createdBy: "system", lane: true }))).toBe(true);
    expect(
      isBackgroundBotThread(
        thread("subagent", {
          lineage: { rootThreadId: parent, parentThreadId: parent, relationshipToParent: null },
        }),
      ),
    ).toBe(true);
    expect(
      isBackgroundBotThread(
        thread("workflow", { workflowRun: {} as NonNullable<Thread["workflowRun"]> }),
      ),
    ).toBe(true);
    expect(isBackgroundBotThread(thread("worktree", { worktreePath: "/worktrees/lane" }))).toBe(
      true,
    );
    expect(isBackgroundBotThread(thread("jobs", { title: "Chief · scheduled jobs" }))).toBe(true);
    expect(
      isBackgroundBotThread(thread("mid-pointer", { lane: true, title: "Status 👉 later" })),
    ).toBe(true);
    expect(isHumanThread(thread("lane", { lane: true }))).toBe(false);
  });

  it("keeps a waiting or failed lane with its parent, and every other thread in the sidebar", () => {
    // A lane that waits or failed still follows its parent.
    expect(isBackgroundBotThread(thread("failed", { lane: true, run: "failed" }))).toBe(true);
    expect(
      isBackgroundBotThread(thread("waiting", { lane: true, hasPendingUserInput: true })),
    ).toBe(true);
    expect(isHumanThread(thread("pointer", { lane: true, title: "👉 Review" }))).toBe(true);
    expect(isHumanThread(thread("mine", { lane: true, createdBy: "user" }))).toBe(true);
    expect(
      isHumanThread(
        thread("answered", { lane: true, latestUserAuthoredMessageAt: "2026-11-25T00:00:00Z" }),
      ),
    ).toBe(true);
    // A report a bot opened on its own is no lane.
    expect(isHumanThread(thread("digest", { title: "Chief · inbox digest · Nov 26" }))).toBe(true);
    expect(isHumanThread(thread("system", { createdBy: "system" }))).toBe(true);
  });

  it("needs the user when waiting on them, opened for them, or the last run failed", () => {
    expect(threadNeedsMe(thread("failed", { lane: true, run: "failed" }))).toBe(true);
    expect(threadNeedsMe(thread("pointer", { lane: true, title: "👉 Choose" }))).toBe(true);
    expect(threadNeedsMe(thread("approval", { lane: true, hasPendingApprovals: true }))).toBe(true);
    expect(threadNeedsMe(thread("done", { run: "completed", createdBy: "user" }))).toBe(false);
    expect(threadNeedsMe(thread("lane", { lane: true, run: "completed" }))).toBe(false);
    expect(threadNeedsMe(thread("jobs", { title: "Chief · scheduled jobs" }))).toBe(false);
  });

  it("needs the user for a bot's own report until they answer it or mark it done", () => {
    const digest = { title: "Chief · inbox digest · Nov 26", run: "completed" as const };
    expect(threadNeedsMe(thread("digest", digest))).toBe(true);
    expect(
      threadNeedsMe(
        thread("answered", { ...digest, latestUserAuthoredMessageAt: "2026-11-26T15:00:00Z" }),
      ),
    ).toBe(false);
    expect(threadNeedsMe(thread("done", { ...digest, title: "✅ Inbox digest read" }))).toBe(false);
    expect(threadNeedsMe(thread("mine", { ...digest, createdBy: "user" }))).toBe(false);
  });
});

describe("isInboxLane", () => {
  const at = "2026-12-22T20:00:00.000Z";
  const group = { id: "g", title: "Lanes" } as unknown as Thread["group"];

  it.each([
    ["the user started", thread("a", { createdBy: "user" }), false],
    ["the user wrote in", thread("b", { latestUserAuthoredMessageAt: at }), false],
    ["the user pinned", thread("c", { pinnedAt: at }), false],
    ["a bot pointed at the user", thread("d", { title: "👉 Pick a logo" }), false],
    ["a bot launched", thread("e", { lane: true, run: "running" }), true],
    ["a bot opened with no launcher and no worktree", thread("f"), true],
    ["the system started", thread("g", { createdBy: "system" }), true],
    ["a bot grouped", thread("h", { group }), true],
    ["a bot left failed", thread("i", { run: "failed" }), true],
  ])("reads a thread %s", (_name, entry, lane) => {
    expect(isInboxLane(entry)).toBe(lane);
  });

  it("follows a placement override over the rule, but not over a pin", () => {
    const lane = thread("lane");
    const mine = thread("mine", { createdBy: "user" });
    expect(isInboxLane(lane, { [sidebarThreadKey(lane)]: "main" })).toBe(false);
    expect(isInboxLane(mine, { [sidebarThreadKey(mine)]: "background" })).toBe(true);
    const pinned = thread("mine", { createdBy: "user", pinnedAt: at });
    expect(isInboxLane(pinned, { [sidebarThreadKey(mine)]: "background" })).toBe(false);
  });
});

describe("isThreadRunning", () => {
  const awaited = [{ taskId: "bash-1", kind: "command", awaited: true }] as const;

  it("counts every open run status, a turn that ended included", () => {
    for (const run of ["preparing", "queued", "starting", "running", "waiting"] as const) {
      expect(isThreadRunning(thread(run, { run }))).toBe(true);
    }
    const ended = thread("ended", { run: "waiting" });
    expect(isThreadRunning({ ...ended, latestRun: { ...ended.latestRun!, turnEnded: true } })).toBe(
      true,
    );
  });

  it("counts a finished turn its awaited background work holds, unless the run failed", () => {
    expect(
      isThreadRunning(thread("held", { run: "completed", pendingBackgroundTasks: awaited })),
    ).toBe(true);
    expect(
      isThreadRunning(
        thread("subagent", {
          run: "completed",
          pendingBackgroundTasks: [{ taskId: "agent-1", kind: "subagent" }],
        }),
      ),
    ).toBe(true);
    expect(
      isThreadRunning(thread("failed", { run: "failed", pendingBackgroundTasks: awaited })),
    ).toBe(false);
  });

  it("leaves out finished runs and work nothing waits on", () => {
    expect(isThreadRunning(thread("done", { run: "completed" }))).toBe(false);
    expect(isThreadRunning(thread("never-ran"))).toBe(false);
    expect(
      isThreadRunning(
        thread("dev-server", {
          run: "completed",
          pendingBackgroundTasks: [{ taskId: "dev-server", kind: "command" }],
        }),
      ),
    ).toBe(false);
  });
});

describe("placement overrides", () => {
  const lane = thread("lane", { lane: true, run: "completed" });
  const mine = thread("mine", { createdBy: "user", run: "completed" });
  const digest = thread("digest", { title: "Chief · inbox digest", run: "completed" });
  const key = (entry: Thread) => sidebarThreadKey(entry);

  it("keeps a delegated lane in the main sidebar when forced to main", () => {
    expect(isBackgroundBotThread(lane, { [key(lane)]: "main" })).toBe(false);
    expect(isHumanThread(lane, { [key(lane)]: "main" })).toBe(true);
  });

  it("nests a thread the user started, or a bot's report, under its parent when forced", () => {
    expect(isBackgroundBotThread(mine, { [key(mine)]: "background" })).toBe(true);
    expect(isBackgroundBotThread(digest, { [key(digest)]: "background" })).toBe(true);
    expect(isBackgroundBotThread(mine)).toBe(false);
  });

  it("lets an override place a thread that waits on the user, which Action needed then shows", () => {
    for (const waiting of [
      thread("approval", { hasPendingApprovals: true }),
      thread("input", { hasPendingUserInput: true }),
      thread("plan", { hasActionableProposedPlan: true }),
      thread("failed", { run: "failed" }),
      thread("pointer", { title: "👉 Pick" }),
    ]) {
      expect(isBackgroundBotThread(waiting, { [key(waiting)]: "background" })).toBe(true);
      expect(isBackgroundBotThread(waiting, { [key(waiting)]: "main" })).toBe(false);
    }
  });

  it("ignores overrides for other threads", () => {
    expect(isBackgroundBotThread(lane, { [key(mine)]: "main" })).toBe(true);
  });

  it("leaves a forced-background report out of Needs me", () => {
    expect(threadNeedsMe(digest)).toBe(true);
    expect(threadNeedsMe(digest, { [key(digest)]: "background" })).toBe(false);
    expect(threadNeedsMe(digest, { [key(digest)]: "main" })).toBe(true);
  });

  it("sets an override only when it differs from the automatic placement", () => {
    expect(toggleThreadPlacementOverride({}, lane, "main")).toEqual({ [key(lane)]: "main" });
    expect(toggleThreadPlacementOverride({}, mine, "background")).toEqual({
      [key(mine)]: "background",
    });
    expect(toggleThreadPlacementOverride({}, lane, "background")).toEqual({});
    expect(toggleThreadPlacementOverride({}, mine, "main")).toEqual({});
  });

  it("clears the override when the thread returns to its automatic placement", () => {
    const other = { [key(mine)]: "background" as const };
    expect(
      toggleThreadPlacementOverride({ [key(lane)]: "main", ...other }, lane, "background"),
    ).toEqual(other);
    expect(toggleThreadPlacementOverride({ [key(mine)]: "background" }, mine, "main")).toEqual({});
  });

  it("sets an override against Inbox mode's rule, under which a wake thread leaves the sidebar", () => {
    const wake = thread("wake", { title: "Desk · wake" });
    expect(toggleThreadPlacementOverride({}, wake, "main", undefined, true)).toEqual({
      [key(wake)]: "main",
    });
    expect(
      toggleThreadPlacementOverride({ [key(wake)]: "main" }, wake, "background", undefined, true),
    ).toEqual({});
  });

  it("moves overridden threads between the list and their parent", () => {
    const parent = thread("parent", { createdBy: "user" });
    const child = (id: string) =>
      thread(id, {
        createdBy: "user",
        run: "completed",
        lineage: {
          rootThreadId: ThreadId.make("parent"),
          parentThreadId: ThreadId.make("parent"),
          relationshipToParent: "fork",
        },
      });
    const kept = child("kept");
    const nestedByHand = child("nested-by-hand");
    const threads = [parent, lane, kept, nestedByHand];
    const result = applyHybridThreads(partition({ activeThreads: threads }), {
      enabled: true,
      lineageThreads: threads,
      unlistedChildren: [],
      tileParentKeys: new Set(),
      shownAboveKeys: new Set(),
      placementOverrides: { [key(lane)]: "main", [key(nestedByHand)]: "background" },
    });
    expect(ids(result.activeThreads)).toEqual(["parent", "lane", "kept"]);
    expect(ids(result.forkHierarchy.nestedByParentKey.get(key(parent))?.finished ?? [])).toEqual([
      "nested-by-hand",
    ]);
  });

  it("no longer counts a forced-background report as needing the user", () => {
    expect(threadNeedsMe(digest)).toBe(true);
    expect(threadNeedsMe(digest, { [key(digest)]: "background" })).toBe(false);
  });
});

describe("project menu multi-select", () => {
  it("toggles a project on Shift-, ⌘- or Ctrl-click and picks only it otherwise", () => {
    const click = { shiftKey: false, metaKey: false, ctrlKey: false };
    expect(isProjectScopeMultiSelectClick(click)).toBe(false);
    expect(isProjectScopeMultiSelectClick({ ...click, shiftKey: true })).toBe(true);
    expect(isProjectScopeMultiSelectClick({ ...click, metaKey: true })).toBe(true);
    expect(isProjectScopeMultiSelectClick({ ...click, ctrlKey: true })).toBe(true);
  });
});

describe("saved project views", () => {
  const presets: SidebarFilterPreset[] = [
    { id: "a", name: "Bots", projectKeys: ["env:1", "env:2"] },
    { id: "b", name: "Work", projectKeys: ["env:3"] },
  ];
  let next = 0;
  const makeId = () => `new-${++next}`;

  it("matches a scope regardless of order", () => {
    expect(findSidebarFilterPreset(presets, ["env:2", "env:1"])?.id).toBe("a");
    expect(findSidebarFilterPreset(presets, ["env:1"])).toBeNull();
    expect(findSidebarFilterPreset(presets, [])).toBeNull();
  });

  it("adds a view, and renames the existing one for a set already saved", () => {
    expect(
      addSidebarFilterPreset(presets, { name: " Home ", projectKeys: ["env:4"] }, makeId),
    ).toEqual([...presets, { id: "new-1", name: "Home", projectKeys: ["env:4"] }]);
    expect(
      addSidebarFilterPreset(presets, { name: "Desk", projectKeys: ["env:3"] }, makeId),
    ).toEqual([presets[0], { id: "b", name: "Desk", projectKeys: ["env:3"] }]);
    expect(addSidebarFilterPreset(presets, { name: " ", projectKeys: ["env:4"] }, makeId)).toBe(
      presets,
    );
    expect(addSidebarFilterPreset(presets, { name: "Empty", projectKeys: [] }, makeId)).toBe(
      presets,
    );
  });

  it("removes and renames views", () => {
    expect(removeSidebarFilterPreset(presets, "a")).toEqual([presets[1]]);
    const removed = removeSidebarFilterPreset(presets, "a");
    expect(restoreSidebarFilterPreset(removed, presets, "a")).toEqual(presets);
    const savedAgain = addSidebarFilterPreset(
      removed,
      { name: "Again", projectKeys: ["env:1", "env:2"] },
      makeId,
    );
    expect(restoreSidebarFilterPreset(savedAgain, presets, "a")).toEqual(presets);
    expect(renameSidebarFilterPreset(presets, "a", "Desks")[0]?.name).toBe("Desks");
    expect(renameSidebarFilterPreset(presets, "a", "   ")).toBe(presets);
  });

  it("toggles a view's scope on and off", () => {
    expect(toggledPresetScope(presets[0]!, [])).toEqual(["env:1", "env:2"]);
    expect(toggledPresetScope(presets[0]!, ["env:2", "env:1"])).toEqual([]);
    expect(toggledPresetScope(presets[0]!, ["env:3"])).toEqual(["env:1", "env:2"]);
  });
});

describe("stored views", () => {
  it("keeps well-formed views once each", () => {
    expect(
      normalizeSidebarFilterPresets([
        { id: "a", name: "Bots", projectKeys: ["env:1", "env:1", 3] },
        { id: "a", name: "Again", projectKeys: ["env:2"] },
        { id: "", name: "No id", projectKeys: ["env:2"] },
        { id: "c", name: "No projects", projectKeys: [] },
        "junk",
      ]),
    ).toEqual([{ id: "a", name: "Bots", projectKeys: ["env:1"] }]);
    expect(normalizeSidebarFilterPresets(undefined)).toEqual([]);
  });
});
