import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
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

it("counts what a closed sidebar hides", () => {
  const open = shell("open");
  const side = shell("side");
  const sideChat = { ...side, lineage: { ...side.lineage, sideChat: true } };
  const threads = [
    shell("finished"),
    shell("seen", { seen: true }),
    shell("approval", { approval: true, seen: true }),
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
    { ...sideChat, hasPendingApprovals: true },
    sideChat,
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
      asks: new Map([["env-1:x", []]]),
      readByUser: new Set(),
    }),
  ).toEqual({ approval: 4, input: 0, request: 0, failed: 0, done: 1 });
});

it("counts a bot's report the user never opened, though its thread is a lane", () => {
  const { lastVisitedAt: _, ...unopened } = shell("report", { lane: true });
  const report = { ...unopened, createdAt: BEFORE };
  const count = (thread: EnvironmentThreadShell, readByUser: ReadonlySet<string>) =>
    countSidebarAttention({
      threads: [thread],
      openThreadKey: null,
      now: NOW,
      localLastVisitedAt: {},
      asks: new Map(),
      readByUser,
    });
  const reported = new Set([sidebarThreadKey(report)]);
  expect(count(report, new Set()).done).toBe(0);
  expect(count(report, reported).done).toBe(1);
  // Reading clears a reply, not a failure.
  const failed = { ...report, latestRun: { ...report.latestRun, status: "failed" as const } };
  expect(count({ ...report, lastVisitedAt: NOW }, reported)).toMatchObject({ failed: 0, done: 0 });
  expect(count({ ...failed, lastVisitedAt: NOW }, reported)).toMatchObject({ failed: 1, done: 0 });
});

it("still counts the user's own failed thread once they read it, as its Space does", () => {
  const thread = shell("mine", { seen: true });
  const failed = { ...thread, latestRun: { ...thread.latestRun, status: "failed" as const } };
  const count = countSidebarAttention({
    threads: [failed],
    openThreadKey: null,
    now: NOW,
    localLastVisitedAt: {},
    asks: new Map(),
    readByUser: new Set(),
  });
  expect(count).toMatchObject({ failed: 1, done: 0 });
});
