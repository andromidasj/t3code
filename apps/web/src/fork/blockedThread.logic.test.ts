import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { isBlockedUnseen } from "./blockedThread.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

const NOW = "2026-11-28T12:00:00.000Z";
const ENDED = "2026-11-28T11:00:00.000Z";
const BEFORE = "2026-11-28T10:00:00.000Z";

const base = makeThreadFixture({
  environmentId: EnvironmentId.make("env"),
  id: ThreadId.make("blocked"),
});
const run = {
  runId: RunId.make("run"),
  status: "completed" as const,
  requestedAt: null,
  startedAt: BEFORE,
  completedAt: ENDED,
  assistantMessageId: null,
};
const blocked: EnvironmentThreadShell = {
  ...base,
  source: { ...base.source, latestRunPermissionDenied: true },
  latestRun: run,
  lastVisitedAt: BEFORE,
};
const { lastVisitedAt: _visit, ...unvisited } = blocked;
const key = sidebarThreadKey(blocked);

it.each<[string, boolean, EnvironmentThreadShell, Record<string, string>?]>([
  ["unseen", true, blocked],
  ["never opened", true, { ...blocked, lastVisitedAt: null }],
  ["seen on the server", false, { ...blocked, lastVisitedAt: NOW }],
  ["seen only on this device, on a server that keeps no visits", false, unvisited, { [key]: NOW }],
  ["last seen here before its run ended, on such a server", true, unvisited, { [key]: BEFORE }],
  ["marked unread on the server after a visit here", true, blocked, { [key]: NOW }],
  ["running again", false, { ...blocked, latestRun: { ...run, status: "running" } }],
  ["settled", false, { ...blocked, settledOverride: "settled" }],
  ["snoozed", false, { ...blocked, snoozedUntil: "2026-11-29T00:00:00.000Z", snoozedAt: NOW }],
  ["whose subagent is asking", false, { ...blocked, pendingSubagentRequest: "approval" }],
  ["archived", false, { ...blocked, archivedAt: NOW }],
  ["on a server that doesn't say", false, { ...blocked, source: base.source }],
])("a blocked thread %s needs the user: %s", (_name, needs, thread, localLastVisitedAt = {}) => {
  expect(isBlockedUnseen(thread, { now: NOW, localLastVisitedAt })).toBe(needs);
});
