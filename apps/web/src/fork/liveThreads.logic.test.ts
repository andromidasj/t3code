import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { canHoldAsk, isLiveThread, withoutThreadsShownAbove } from "./liveThreads.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

const bots = EnvironmentId.make("bots");
const NOW = "2026-11-25T12:00:00.000Z";

type RunStatus = "running" | "completed" | "failed";

function thread(
  id: string,
  project: string,
  options: {
    readonly environmentId?: EnvironmentId;
    readonly pinOrder?: string;
    readonly run?: RunStatus;
    readonly completedAt?: string;
    readonly lastVisitedAt?: string | null;
    readonly bot?: boolean;
    readonly settled?: boolean;
    readonly snoozedUntil?: string;
    readonly subagentOf?: string;
    readonly delegatedFrom?: string;
    readonly approval?: boolean;
    readonly title?: string;
    readonly provider?: string;
    readonly userMessageAt?: string;
  } = {},
) {
  const threadId = ThreadId.make(id);
  const base = makeThreadFixture({
    environmentId: options.environmentId ?? bots,
    id: threadId,
    projectId: ProjectId.make(project),
    title: options.title ?? id,
    ...(options.provider ? { providerInstanceId: ProviderInstanceId.make(options.provider) } : {}),
    ...(options.subagentOf
      ? {
          lineage: {
            rootThreadId: ThreadId.make(options.subagentOf),
            parentThreadId: ThreadId.make(options.subagentOf),
            relationshipToParent: "subagent" as const,
          },
        }
      : {}),
  });
  return {
    ...base,
    pinnedAt: options.pinOrder === undefined ? null : "2026-11-01T00:00:00.000Z",
    pinOrderKey: options.pinOrder ?? null,
    settledOverride: options.settled ? ("settled" as const) : null,
    snoozedUntil: options.snoozedUntil ?? null,
    hasPendingApprovals: options.approval ?? false,
    latestUserMessageAt: options.userMessageAt ?? null,
    lastVisitedAt: options.lastVisitedAt === undefined ? null : options.lastVisitedAt,
    delegatedFrom:
      options.delegatedFrom === undefined
        ? null
        : { environmentId: bots, threadId: ThreadId.make(options.delegatedFrom), title: "parent" },
    latestRun:
      options.run === undefined
        ? null
        : {
            runId: RunId.make(`${id}-run`),
            status: options.run,
            requestedAt: null,
            startedAt: null,
            completedAt: options.completedAt ?? null,
            assistantMessageId: null,
          },
    // A provider's own subagent: the provider created it for the agent.
    source: options.subagentOf
      ? { ...base.source, createdBy: "agent" as const, creationSource: "provider" as const }
      : { ...base.source, createdBy: options.bot ? ("agent" as const) : ("user" as const) },
  };
}

type Thread = ReturnType<typeof thread>;

describe("threads shown above the list", () => {
  it("leaves them out of every section, and keeps them searchable", () => {
    const main = thread("main", "penny", { pinOrder: "a" });
    const second = thread("second", "penny", { pinOrder: "b" });
    const active = thread("active", "chief");
    const lane = thread("lane", "chief", { bot: true, run: "running" });
    const otherBot = thread("other bot", "chief", { bot: true, run: "completed" });
    const settled = thread("settled", "chief", { settled: true });
    const partition = {
      pinnedThreads: [main, second],
      activeThreads: [active, lane],
      workingThreads: [],
      snoozedThreads: [],
      settledThreads: [settled],
      forkHierarchy: {
        enabled: true,
        hiddenThreads: [otherBot] as Thread[],
        nestedByParentKey: new Map(),
        hiddenParents: [],
        unlistedChildKeys: new Set<string>(),
      },
    };
    const shown = new Set([main, lane, settled].map(sidebarThreadKey));
    const result = withoutThreadsShownAbove(partition, shown);
    expect(result.pinnedThreads.map((entry) => entry.id)).toEqual(["second"]);
    expect(result.activeThreads.map((entry) => entry.id)).toEqual(["active"]);
    expect(result.settledThreads).toEqual([]);
    expect(result.forkHierarchy.hiddenThreads.map((entry) => entry.id)).toEqual([
      "other bot",
      "main",
      "lane",
      "settled",
    ]);
    expect(withoutThreadsShownAbove(partition, new Set())).toBe(partition);
  });
});

describe("live threads", () => {
  it("are neither archived, settled nor snoozed", () => {
    expect(isLiveThread(thread("open", "chief"), NOW)).toBe(true);
    expect(isLiveThread(thread("settled", "chief", { settled: true }), NOW)).toBe(false);
    expect(
      isLiveThread(thread("snoozed", "chief", { snoozedUntil: "2026-11-26T12:00:00.000Z" }), NOW),
    ).toBe(false);
    expect(
      isLiveThread({ ...thread("archived", "chief"), archivedAt: "2026-11-01T00:00:00.000Z" }, NOW),
    ).toBe(false);
  });

  it("reads the asks of a workflow's agent, which it doesn't list, but not of a side chat", () => {
    const step = thread("step", "chief", { subagentOf: "root" });
    const agent = { ...step, lineage: { ...step.lineage, workflowStep: true as const } };
    expect([isLiveThread(agent, NOW), canHoldAsk(agent, NOW)]).toEqual([false, true]);
    expect(canHoldAsk({ ...agent, settledOverride: "settled" }, NOW)).toBe(false);
    const sideChat = { ...agent, lineage: { ...agent.lineage, sideChat: true as const } };
    expect(canHoldAsk(sideChat, NOW)).toBe(false);
  });
});
