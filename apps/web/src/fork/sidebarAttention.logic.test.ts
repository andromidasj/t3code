import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { countSidebarAttention } from "./sidebarAttention.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

const env = EnvironmentId.make("env");
const NOW = "2026-11-28T12:00:00.000Z";
const FINISHED = "2026-11-28T11:00:00.000Z";
const BEFORE = "2026-11-28T10:00:00.000Z";

function shell(id: string, options: { lane?: boolean; approval?: boolean; seen?: boolean } = {}) {
  const base = makeThreadFixture({ environmentId: env, id: ThreadId.make(id), title: id });
  return {
    ...base,
    source: { ...base.source, createdBy: options.lane ? ("agent" as const) : ("user" as const) },
    delegatedFrom: options.lane
      ? { environmentId: env, threadId: ThreadId.make("parent"), title: "" }
      : null,
    hasPendingApprovals: options.approval ?? false,
    lastVisitedAt: options.seen ? NOW : BEFORE,
    latestRun: {
      runId: RunId.make(id),
      status: "completed" as const,
      requestedAt: null,
      startedAt: BEFORE,
      completedAt: FINISHED,
      assistantMessageId: null,
    },
  };
}

function blocked(id: string, options?: Parameters<typeof shell>[1]) {
  const thread = shell(id, options);
  return { ...thread, source: { ...thread.source, latestRunPermissionDenied: true } };
}

it("counts what a closed sidebar hides", () => {
  const open = shell("open");
  const threads = [
    shell("finished"),
    shell("seen", { seen: true }),
    shell("approval", { approval: true, seen: true }),
    // It ended on tool calls the provider blocked, so it waits on the user until opened.
    blocked("blocked"),
    blocked("blocked-seen", { seen: true }),
    blocked("lane-blocked", { lane: true }),
    blocked("lane-blocked-seen", { lane: true, seen: true }),
    blocked("lane-blocked-approval", { lane: true, approval: true }),
    shell("lane-finished", { lane: true }),
    shell("lane-approval", { lane: true, approval: true }),
    // The task's request also marks its parent: it is counted only where it was asked.
    { ...shell("parent", { seen: true }), pendingSubagentRequest: "user_input" as const },
    {
      ...shell("step", { approval: true }),
      lineage: {
        ...shell("step").lineage,
        relationshipToParent: "subagent" as const,
        workflowStep: true,
      },
    },
    { ...shell("settled"), settledOverride: "settled" as const },
    { ...shell("snoozed"), snoozedUntil: "2026-11-29T00:00:00.000Z", snoozedAt: NOW },
    { ...shell("archived"), archivedAt: NOW },
    open,
  ];
  expect(
    countSidebarAttention({
      threads,
      openThreadKey: sidebarThreadKey(open),
      now: NOW,
      localLastVisitedAt: {},
      placementOverrides: {},
      launcherEdges: new Map(),
      inboxMode: false,
    }),
  ).toEqual({ approval: 4, input: 2, request: 0, failed: 0, done: 1 });
});
