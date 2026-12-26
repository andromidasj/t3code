import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { backgroundDescendants, cascadeVia } from "./settleCascade";

const NOW = "2026-12-03T12:00:00.000Z";
const AT = DateTime.makeUnsafe(NOW);
const env = EnvironmentId.make("bots");

function shell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> & { readonly from?: string } = {},
): EnvironmentThreadShell {
  const { from, ...rest } = overrides;
  const threadId = ThreadId.make(id);
  const instance = ProviderInstanceId.make("claude");
  return presentThreadShell(env, {
    id: threadId,
    projectId: ProjectId.make("desk"),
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
    ...(from === undefined
      ? {}
      : { delegatedFrom: { environmentId: env, threadId: ThreadId.make(from), title: "" } }),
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
    ...rest,
  });
}

const key = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
const ids = (threads: readonly EnvironmentThreadShell[]) => threads.map((thread) => thread.id);

describe("backgroundDescendants", () => {
  const parent = shell("parent", { createdBy: "user", creationSource: "web" });
  const running = shell("running", {
    from: "parent",
    status: "running",
    activityRunStatus: "running",
  });
  const done = shell("done", { from: "parent" });
  const grandchild = shell("grandchild", { from: "done" });
  const delegated = shell("thread:delegated-task:1", {
    lineage: {
      rootThreadId: parent.id,
      parentThreadId: parent.id,
      relationshipToParent: "subagent",
    },
  });
  const settle = (threads: readonly EnvironmentThreadShell[], overrides = {}) =>
    ids(backgroundDescendants(key(parent), threads, { placementOverrides: overrides, now: NOW }));

  it("stops at a native group, including a delegated task or its descendants", () => {
    const group = { id: "keep", name: "Keep" };
    expect(settle([parent, { ...done, group }, grandchild, { ...delegated, group }])).toEqual([]);
    expect(settle([parent, done, grandchild])).toEqual(["done", "grandchild"]);
  });

  it("names the lanes between each lane and the parent, nearest the parent first", () => {
    const greatGrandchild = shell("great-grandchild", { from: "grandchild" });
    const threads = [parent, running, done, grandchild, greatGrandchild];
    const via = cascadeVia(key(parent), [running, grandchild, greatGrandchild], threads);
    expect(via.get(key(running))).toEqual([]);
    expect(via.get(key(grandchild))).toEqual([key(done)]);
    expect(via.get(key(greatGrandchild))).toEqual([key(done), key(grandchild)]);
  });

  it("settles every background lane under the parent, at any depth, running ones included", () => {
    expect(settle([parent, running, done, grandchild, delegated])).toEqual([
      "running",
      "done",
      "grandchild",
      "thread:delegated-task:1",
    ]);
  });

  it("leaves children the user pinned, wrote in or moved to the main list, and their lanes", () => {
    const pinned = shell("pinned", { from: "parent", pinnedAt: AT });
    const wrote = shell("wrote", { from: "parent", latestUserAuthoredMessageAt: AT });
    const moved = shell("moved", { from: "parent" });
    const underMoved = shell("under-moved", { from: "moved" });
    const wroteTask = shell("thread:delegated-task:2", {
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
      },
      latestUserAuthoredMessageAt: AT,
    });
    expect(
      settle([parent, pinned, wrote, moved, underMoved, wroteTask], { [key(moved)]: "main" }),
    ).toEqual([]);
  });

  it("leaves a lane the user wrote in even with a saved background override, and its lanes", () => {
    const wrote = shell("wrote", { from: "parent", latestUserAuthoredMessageAt: AT });
    const underWrote = shell("under-wrote", { from: "wrote" });
    expect(settle([parent, wrote, underWrote], { [key(wrote)]: "background" })).toEqual([]);
  });

  it("leaves a lane pinned to a Space grid, and its lanes", () => {
    const gridPinned = shell("grid-pinned", { from: "parent" });
    const underPinned = shell("under-pinned", { from: "grid-pinned" });
    const result = backgroundDescendants(key(parent), [parent, gridPinned, underPinned, done], {
      placementOverrides: {},
      now: NOW,
      keptKeys: new Set([key(gridPinned)]),
    });
    expect(ids(result)).toEqual(["done"]);
  });

  it("leaves a lane snoozed until later, and its lanes, but not one whose snooze expired", () => {
    const snoozed = shell("snoozed", {
      from: "parent",
      snoozedUntil: DateTime.makeUnsafe("2026-12-03T15:00:00.000Z"),
    });
    const underSnoozed = shell("under-snoozed", { from: "snoozed" });
    const expired = shell("expired", {
      from: "parent",
      snoozedUntil: DateTime.makeUnsafe("2026-12-03T11:00:00.000Z"),
    });
    const result = backgroundDescendants(key(parent), [parent, snoozed, underSnoozed, expired], {
      placementOverrides: {},
      now: NOW,
    });
    expect(ids(result)).toEqual(["expired"]);
  });

  it("leaves provider-native subagents and workflow steps the sidebar never lists, and their lanes", () => {
    const providerSubagent = shell("claude-task-subagent", {
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
      },
      creationSource: "provider",
    });
    const underSubagent = shell("under-subagent", { from: "claude-task-subagent" });
    const workflowStep = shell("workflow-step", {
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: parent.id,
        relationshipToParent: null,
        workflowStep: true,
      },
    });
    expect(settle([parent, providerSubagent, underSubagent, workflowStep, done])).toEqual(["done"]);
  });

  it("skips lanes already settled or archived, and other parents' lanes", () => {
    const settled = shell("settled", { from: "parent", settledOverride: "settled" });
    const archived = shell("archived", { from: "parent", archivedAt: AT });
    const elsewhere = shell("elsewhere", { from: "other" });
    expect(settle([parent, settled, archived, elsewhere, shell("other")])).toEqual([]);
  });

  it("follows a lane's launcher when nothing else names its parent", () => {
    const launched = shell("mcp:launch:1", { worktreePath: "/worktrees/one" });
    const result = backgroundDescendants(key(parent), [parent, launched], {
      placementOverrides: {},
      now: NOW,
      launcherEdges: new Map([[key(launched), key(parent)]]),
    });
    expect(ids(result)).toEqual(["mcp:launch:1"]);
  });

  it("follows the launcher of a lane launched into the project root", () => {
    const launched = shell("mcp:launch:root");
    const options = { placementOverrides: {}, now: NOW };
    expect(backgroundDescendants(key(parent), [parent, launched], options)).toEqual([]);
    const result = backgroundDescendants(key(parent), [parent, launched], {
      ...options,
      launcherEdges: new Map([[key(launched), key(parent)]]),
    });
    expect(ids(result)).toEqual(["mcp:launch:root"]);
  });
});
