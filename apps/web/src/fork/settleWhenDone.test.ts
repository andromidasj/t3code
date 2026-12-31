import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  clearSettleWhenDoneFor,
  createSettleWhenDoneRunner,
  intermediateOwnerKeys,
  markSettleWhenDone,
  observeSettledRoot,
  readSettleWhenDoneMarks,
  settleWhenDoneVerdict,
} from "./settleWhenDone";
import { sidebarThreadKey } from "./sidebarHierarchy";

const NOW = "2026-12-03T12:00:00.000Z";
const AT = DateTime.makeUnsafe(NOW);
const env = EnvironmentId.make("bots");

function shell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): EnvironmentThreadShell {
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
    delegatedFrom: { environmentId: env, threadId: ThreadId.make("parent"), title: "" },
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

const context = { now: NOW };
const verdict = (thread: EnvironmentThreadShell | null, extra: Partial<typeof context> = {}) =>
  settleWhenDoneVerdict(thread, { ...context, ...extra });
const PARENT_KEY = sidebarThreadKey({ environmentId: env, id: ThreadId.make("parent") });
const keyOf = (id: string) => sidebarThreadKey({ environmentId: env, id: ThreadId.make(id) });

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("settleWhenDoneVerdict", () => {
  it("waits while the lane runs and settles it once the run completes cleanly", () => {
    expect(verdict(shell("lane", { status: "running" }))).toBe("wait");
    expect(verdict(shell("lane", { status: "waiting" }))).toBe("wait");
    expect(verdict(shell("lane"))).toBe("settle");
    expect(verdict(null)).toBe("wait");
  });

  it("leaves a lane open that ends up needing the user or ends any way but cleanly", () => {
    expect(verdict(shell("lane", { hasActionableProposedPlan: true }))).toBe("clear");
    expect(verdict(shell("lane", { status: "failed" }))).toBe("clear");
    expect(verdict(shell("lane", { status: "interrupted" }))).toBe("clear");
  });

  it("drops the mark once the user takes the lane over or it settled some other way", () => {
    expect(verdict(shell("lane", { latestUserAuthoredMessageAt: AT }))).toBe("clear");
    expect(verdict(shell("lane", { pinnedAt: AT }))).toBe("clear");
    expect(
      verdict(shell("lane", { snoozedUntil: DateTime.makeUnsafe("2026-12-03T15:00:00.000Z") })),
    ).toBe("clear");
    expect(verdict(shell("lane", { settledOverride: "settled", settledAt: AT }))).toBe("clear");
  });
});

describe("settle-when-done marks", () => {
  const apply = (
    runner: ReturnType<typeof createSettleWhenDoneRunner>,
    thread: EnvironmentThreadShell,
    settle: (ref: unknown, owners: readonly string[]) => Promise<{ _tag: string }>,
  ) => {
    const key = sidebarThreadKey(thread);
    return runner({ key, mark: readSettleWhenDoneMarks()[key]!, thread, context, settle });
  };

  it("survive a restart and settle a lane that finished while the app was closed", async () => {
    const running = shell("running", { status: "running" });
    const finished = shell("finished");
    markSettleWhenDone([running, finished], () => [PARENT_KEY]);

    const settle = vi.fn(async () => ({ _tag: "Success" }));
    const runner = createSettleWhenDoneRunner();
    await apply(runner, running, settle);
    await apply(runner, finished, settle);

    expect(settle).toHaveBeenCalledExactlyOnceWith(scopeThreadRef(env, finished.id), [PARENT_KEY]);
    expect(Object.keys(readSettleWhenDoneMarks())).toEqual([sidebarThreadKey(running)]);
  });

  it("clears a lane whose run failed without settling it", async () => {
    const failed = shell("failed", { status: "failed" });
    markSettleWhenDone([failed], () => [PARENT_KEY]);
    const settle = vi.fn(async () => ({ _tag: "Success" }));
    await apply(createSettleWhenDoneRunner(), failed, settle);
    expect(settle).not.toHaveBeenCalled();
    expect(readSettleWhenDoneMarks()).toEqual({});
  });

  it("retries a refused settle only after the lane changes", async () => {
    const lane = shell("lane");
    markSettleWhenDone([lane], () => [PARENT_KEY]);
    const settle = vi.fn(async () => ({ _tag: "Failure" }));
    const runner = createSettleWhenDoneRunner();

    await apply(runner, lane, settle);
    await apply(runner, lane, settle);
    expect(settle).toHaveBeenCalledTimes(1);
    await apply(
      runner,
      shell("lane", { updatedAt: DateTime.makeUnsafe("2026-12-03T12:05:00.000Z") }),
      settle,
    );
    expect(settle).toHaveBeenCalledTimes(2);
    expect(Object.keys(readSettleWhenDoneMarks())).toEqual([sidebarThreadKey(lane)]);
  });

  it("keep a mark while its own settle is in flight, so a refused settle can retry", async () => {
    const lane = shell("lane");
    markSettleWhenDone([lane], () => [PARENT_KEY]);
    const pending = Promise.withResolvers<{ _tag: string }>();
    const settle = vi.fn(() => pending.promise);
    const runner = createSettleWhenDoneRunner();
    const finishing = apply(runner, lane, settle);
    await apply(runner, shell("lane", { settledOverride: "settled", settledAt: AT }), settle);
    pending.resolve({ _tag: "Failure" });
    await finishing;
    expect(Object.keys(readSettleWhenDoneMarks())).toEqual([keyOf("lane")]);
  });

  it("drop the marks under a lane the user takes over, but not under one that settled", async () => {
    markSettleWhenDone([shell("middle"), shell("other-middle")], () => [PARENT_KEY]);
    markSettleWhenDone([shell("grandchild")], () => [PARENT_KEY, keyOf("middle")]);
    markSettleWhenDone([shell("other-grandchild")], () => [PARENT_KEY, keyOf("other-middle")]);
    const settle = vi.fn(async () => ({ _tag: "Success" }));
    const runner = createSettleWhenDoneRunner();
    await apply(runner, shell("middle", { status: "running", pinnedAt: AT }), settle);
    await apply(
      runner,
      shell("other-middle", { settledOverride: "settled", settledAt: AT }),
      settle,
    );
    expect(settle).not.toHaveBeenCalled();
    expect(Object.keys(readSettleWhenDoneMarks())).toEqual([keyOf("other-grandchild")]);
  });

  it("name the lanes between the settled thread and each mark, for the watcher to observe", () => {
    markSettleWhenDone([shell("child")], () => [PARENT_KEY]);
    markSettleWhenDone([shell("grandchild")], () => [PARENT_KEY, keyOf("child")]);
    expect(intermediateOwnerKeys(readSettleWhenDoneMarks())).toEqual([keyOf("child")]);
  });

  it("are cancelled when the user unsettles any thread they depend on", () => {
    markSettleWhenDone([shell("child")], () => [PARENT_KEY]);
    markSettleWhenDone([shell("grandchild")], () => [PARENT_KEY, keyOf("child")]);
    markSettleWhenDone([shell("other")], () => [keyOf("elsewhere")]);

    clearSettleWhenDoneFor(PARENT_KEY);
    expect(Object.keys(readSettleWhenDoneMarks())).toEqual([keyOf("other")]);
  });

  it("are cancelled once another client unsettles the thread they follow from", () => {
    const marked = () => Object.keys(readSettleWhenDoneMarks()).length;
    for (let time = 0; time < 2; time += 1) {
      markSettleWhenDone([shell("child")], () => [PARENT_KEY]);
      // Its settle has not reached the shell yet.
      observeSettledRoot(PARENT_KEY, { settledOverride: "active" });
      observeSettledRoot(PARENT_KEY, { settledOverride: "settled" });
      // New work woke it, which is not the user's doing.
      observeSettledRoot(PARENT_KEY, { settledOverride: null });
      expect(marked()).toBe(1);
      observeSettledRoot(PARENT_KEY, { settledOverride: "active" });
      expect(marked()).toBe(0);
    }
  });
});
