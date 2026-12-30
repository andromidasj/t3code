import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  isAgentLaunched,
  isLaunchedLane,
  launcherLookupTargets,
  launchMessageItemId,
  resolveLauncherEdges,
  SENT_BY_SCRIPT,
  senderFromFirstItem,
  workLookupTargets,
} from "./launchedLanes";
import {
  isBackgroundBotThread,
  sidebarThreadKey,
  threadNeedsMe,
  toggleThreadPlacementOverride,
} from "./sidebarHierarchy";

const AT = DateTime.makeUnsafe("2026-11-29T12:00:00.000Z");
const env = EnvironmentId.make("bots");
const key = sidebarThreadKey;

/** A same-environment `t3_thread_launch` lane, as the shell reports it. */
function launched(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): EnvironmentThreadShell {
  const threadId = ThreadId.make(id);
  const instance = ProviderInstanceId.make("claude");
  return presentThreadShell(env, {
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
    latestRunCompletedAt: AT,
    activeRunId: null,
    activityRunStatus: null,
    status: "completed",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: AT,
    latestUserAuthoredMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  });
}

function firstItem(
  threadId: string,
  fields: Partial<Extract<OrchestrationV2TurnItem, { type: "user_message" }>> = {},
): OrchestrationV2TurnItem {
  return {
    id: launchMessageItemId(ThreadId.make(threadId)),
    threadId: ThreadId.make(threadId),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 100,
    status: "completed",
    title: null,
    createdAt: AT,
    updatedAt: AT,
    type: "user_message",
    createdBy: "agent",
    creationSource: "mcp",
    messageId: MessageId.make(threadId),
    inputIntent: "turn_start",
    text: "Brief",
    attachments: [],
    ...fields,
  } as OrchestrationV2TurnItem;
}

describe("launchMessageItemId", () => {
  it("is the server's item id for either MCP launch's message", () => {
    expect(launchMessageItemId(ThreadId.make("mcp:launch:ab12"))).toBe(
      TurnItemId.make("turn-item:message:mcp%3Alaunch%3Aab12"),
    );
    // `create_threads` names its thread and message apart.
    expect(launchMessageItemId(ThreadId.make("thread:mcp:session:reviews:0"))).toBe(
      TurnItemId.make("turn-item:message:message%3Amcp%3Asession%3Areviews%3A0"),
    );
  });
});

describe("senderFromFirstItem", () => {
  const lane = ThreadId.make("mcp:launch:lane");
  it("reads the agent sender of the first message", () => {
    expect(
      senderFromFirstItem(lane, firstItem(lane, { senderThreadId: ThreadId.make("bot") })),
    ).toBe("bot");
  });

  it("tells a script's message, sent from no thread, from a scheduled one", () => {
    expect(senderFromFirstItem(lane, firstItem(lane))).toBe(SENT_BY_SCRIPT);
    const scheduledTaskId = ScheduledTaskId.make("task");
    expect(senderFromFirstItem(lane, firstItem(lane, { scheduledTaskId }))).toBeNull();
  });

  it("names none for a user's message, a linked sender, the lane itself or another item", () => {
    const bot = ThreadId.make("bot");
    expect(senderFromFirstItem(lane, null)).toBeNull();
    expect(
      senderFromFirstItem(lane, firstItem(lane, { createdBy: "user", senderThreadId: bot })),
    ).toBeNull();
    expect(
      senderFromFirstItem(
        lane,
        firstItem(lane, {
          senderThreadId: bot,
          linkedSender: { environmentId: EnvironmentId.make("mac"), threadId: bot, title: "" },
        }),
      ),
    ).toBeNull();
    expect(senderFromFirstItem(lane, firstItem(lane, { senderThreadId: lane }))).toBeNull();
    expect(
      senderFromFirstItem(lane, {
        ...firstItem(lane),
        type: "notification",
      } as unknown as OrchestrationV2TurnItem),
    ).toBeNull();
  });
});

describe("isLaunchedLane", () => {
  it("is an untouched agent thread from MCP with no parent", () => {
    expect(isLaunchedLane(launched("lane"))).toBe(true);
  });

  it("is not a user's, pinned, touched, deleted, workflow, delegated or child thread", () => {
    const bot = ThreadId.make("bot");
    for (const thread of [
      launched("user", { createdBy: "user", creationSource: "web" }),
      launched("web", { creationSource: "web" }),
      launched("pinned", { pinnedAt: AT }),
      launched("touched", { latestUserAuthoredMessageAt: AT }),
      launched("deleted", { deletedAt: AT }),
      launched("delegated", { delegatedFrom: { environmentId: env, threadId: bot, title: "" } }),
      launched("task", {
        lineage: { rootThreadId: bot, parentThreadId: bot, relationshipToParent: "subagent" },
      }),
    ]) {
      expect(isLaunchedLane(thread), thread.id).toBe(false);
    }
    const step = launched("step");
    expect(
      isLaunchedLane({
        ...step,
        workflowRun: { environmentId: env, runId: "run", workflow: "w", step: "s" },
      }),
    ).toBe(false);
  });
});

describe("launcherLookupTargets", () => {
  const lane = launched("lane");
  const middle = launched("middle");
  const bot = launched("bot", { createdBy: "user", creationSource: "web" });
  const threads = [lane, middle, bot];

  it("asks for candidates not answered yet", () => {
    expect(launcherLookupTargets([lane], threads, new Map())).toEqual([
      { environmentId: env, threadId: lane.id },
    ]);
  });

  it("asks for the unanswered lane above a lane's delegated task", () => {
    const task = launched("task", {
      lineage: { rootThreadId: lane.id, parentThreadId: lane.id, relationshipToParent: "subagent" },
    });
    expect(launcherLookupTargets([task], [...threads, task], new Map())).toEqual([
      { environmentId: env, threadId: lane.id },
    ]);
  });

  it("walks up answered lanes to the next launched lane, and stops at one not launched", () => {
    const senders = new Map([[key(lane), middle.id]]);
    expect(launcherLookupTargets([lane], threads, senders)).toEqual([
      { environmentId: env, threadId: middle.id },
    ]);
    const both = new Map([
      [key(lane), middle.id],
      [key(middle), bot.id],
    ]);
    expect(launcherLookupTargets([lane], threads, both)).toEqual([]);
  });

  it("asks nothing for misses, unknown launchers or cycles", () => {
    expect(launcherLookupTargets([lane], threads, new Map([[key(lane), null]]))).toEqual([]);
    expect(
      launcherLookupTargets([lane], threads, new Map([[key(lane), ThreadId.make("gone")]])),
    ).toEqual([]);
    const loop = new Map([
      [key(lane), middle.id],
      [key(middle), lane.id],
    ]);
    expect(launcherLookupTargets([lane, middle], threads, loop)).toEqual([]);
  });
});

describe("resolveLauncherEdges", () => {
  const bot = launched("bot", { createdBy: "user", creationSource: "web" });

  it("links a launched lane to its launcher in the same environment", () => {
    const lane = launched("lane");
    expect(resolveLauncherEdges([bot, lane], new Map([[key(lane), bot.id]]))).toEqual(
      new Map([[key(lane), key(bot)]]),
    );
  });

  it("drops misses, self-references and deleted or missing launchers", () => {
    const lane = launched("lane");
    const gone = launched("gone", { deletedAt: AT });
    expect(resolveLauncherEdges([bot, lane], new Map([[key(lane), null]])).size).toBe(0);
    expect(resolveLauncherEdges([bot, lane], new Map([[key(lane), lane.id]])).size).toBe(0);
    expect(resolveLauncherEdges([lane, gone], new Map([[key(lane), gone.id]])).size).toBe(0);
    expect(
      resolveLauncherEdges([lane], new Map([[key(lane), ThreadId.make("unknown")]])).size,
    ).toBe(0);
  });

  it("drops a loop's edges but keeps a lane that leads into it", () => {
    const a = launched("a");
    const b = launched("b");
    const c = launched("c");
    const edges = resolveLauncherEdges(
      [a, b, c],
      new Map([
        [key(a), b.id],
        [key(b), a.id],
        [key(c), a.id],
      ]),
    );
    expect(edges).toEqual(new Map([[key(c), key(a)]]));
  });

  it("drops the edge once the user pins the lane or writes in it", () => {
    const pinned = launched("pinned", { pinnedAt: AT });
    const touched = launched("touched", { latestUserAuthoredMessageAt: AT });
    const senders = new Map([
      [key(pinned), bot.id],
      [key(touched), bot.id],
    ]);
    expect(resolveLauncherEdges([bot, pinned, touched], senders).size).toBe(0);
  });

  it("still tells whose work a grouped or pinned lane does, and a touched one while it runs", () => {
    const touched = launched("touched", { latestUserAuthoredMessageAt: AT });
    const own = [
      launched("grouped", { group: { id: "g", name: "G" } }),
      launched("pinned", { pinnedAt: AT }),
      launched("busy", {
        latestUserAuthoredMessageAt: AT,
        latestRunCompletedAt: null,
        activeRunId: RunId.make("busy-run"),
        activityRunStatus: "running",
        status: "running",
      }),
    ];
    const threads = [bot, launched("lane"), { ...touched, id: ThreadId.make("done") }, ...own];
    expect(workLookupTargets(threads, new Map()).map((ref) => ref.threadId)).toEqual(
      own.map((lane) => lane.id),
    );
    const senders = new Map(own.map((lane) => [key(lane), bot.id]));
    expect(workLookupTargets(threads, senders)).toEqual([]);
    expect(resolveLauncherEdges(threads, senders).size).toBe(0);
    expect(resolveLauncherEdges(threads, senders, isAgentLaunched)).toEqual(
      new Map(own.map((lane) => [key(lane), key(bot)])),
    );
  });
});

// A lane launched into the project root: no worktree, parent, delegation or workflow run.
describe("a root-workspace launched lane", () => {
  const bot = launched("bot", { createdBy: "user", creationSource: "web" });

  it("is looked up, and once its launch message names a launcher it nests as a lane", () => {
    const lane = launched("mcp:launch:root");
    expect(isBackgroundBotThread(lane)).toBe(false);
    expect(launcherLookupTargets([lane], [bot, lane], new Map())).toHaveLength(1);
    const sender = senderFromFirstItem(lane.id, firstItem(lane.id, { senderThreadId: bot.id }));
    const edges = resolveLauncherEdges([bot, lane], new Map([[key(lane), sender]]));
    expect(edges).toEqual(new Map([[key(lane), key(bot)]]));
    expect(isBackgroundBotThread(lane, {}, edges)).toBe(true);
    // A lane, not a report the bot opened for the user.
    expect(threadNeedsMe(lane, {}, edges)).toBe(false);
  });

  it("does not count agent messages sent to it with t3_thread_send as the user writing", () => {
    // Those move latestUserMessageAt; the server leaves latestUserAuthoredMessageAt alone.
    const lane = launched("mcp:launch:sent", {
      latestUserMessageAt: DateTime.makeUnsafe("2026-11-29T13:00:00.000Z"),
      latestUserAuthoredMessageAt: null,
    });
    expect(isLaunchedLane(lane)).toBe(true);
    const edges = resolveLauncherEdges([bot, lane], new Map([[key(lane), bot.id]]));
    expect(isBackgroundBotThread(lane, {}, edges)).toBe(true);
  });

  it("stays in the main list once the user pins it, writes in it or moves it there", () => {
    const pinned = launched("mcp:launch:pinned", { pinnedAt: AT });
    const touched = launched("mcp:launch:touched", { latestUserAuthoredMessageAt: AT });
    const moved = launched("mcp:launch:moved");
    const overrides = { [key(moved)]: "main" } as const;
    const senders = new Map([pinned, touched, moved].map((lane) => [key(lane), bot.id]));
    const edges = resolveLauncherEdges([bot, pinned, touched, moved], senders);
    expect([...edges.keys()]).toEqual([key(moved)]);
    for (const lane of [pinned, touched, moved]) {
      expect(isBackgroundBotThread(lane, overrides, edges), lane.id).toBe(false);
    }
    // Moving it to the main list keeps an override, since its automatic place is now nested.
    expect(toggleThreadPlacementOverride({}, moved, "main", edges)).toEqual(overrides);
    expect(toggleThreadPlacementOverride(overrides, moved, "background", edges)).toEqual({});
  });

  it("keeps a 👉 title and a wait on the user in view", () => {
    const pointed = launched("mcp:launch:pointed", { title: "👉 Pick one" });
    const edges = resolveLauncherEdges([bot, pointed], new Map([[key(pointed), bot.id]]));
    expect(isBackgroundBotThread(pointed, {}, edges)).toBe(false);
    expect(threadNeedsMe(pointed, {}, edges)).toBe(true);
    const asking = { ...launched("mcp:launch:asking"), hasPendingUserInput: true };
    const askingEdges = resolveLauncherEdges([bot, asking], new Map([[key(asking), bot.id]]));
    expect(threadNeedsMe(asking, {}, askingEdges)).toBe(true);
  });

  it("keeps today's place when another environment launched it", () => {
    const lane = launched("mcp:launch:remote");
    const sender = senderFromFirstItem(
      lane.id,
      firstItem(lane.id, {
        senderThreadId: bot.id,
        linkedSender: { environmentId: EnvironmentId.make("mac"), threadId: bot.id, title: "" },
      }),
    );
    expect(sender).toBeNull();
    const edges = resolveLauncherEdges([bot, lane], new Map([[key(lane), sender]]));
    expect(edges.size).toBe(0);
    expect(isBackgroundBotThread(lane, {}, edges)).toBe(false);
    expect(threadNeedsMe(lane, {}, edges)).toBe(true);
  });
});
