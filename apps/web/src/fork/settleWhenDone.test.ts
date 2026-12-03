import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  clearSettleWhenDoneFor,
  createSettleWhenDoneRunner,
  markSettleWhenDone,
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

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

const context = { placementOverrides: {}, keptKeys: new Set<string>(), now: NOW };
const verdict = (thread: EnvironmentThreadShell | undefined, extra: Partial<typeof context> = {}) =>
  settleWhenDoneVerdict(thread, { ...context, ...extra });
const PARENT_KEY = sidebarThreadKey({ environmentId: env, id: ThreadId.make("parent") });

describe("settleWhenDoneVerdict", () => {
  it("waits while the lane runs and settles it once the run completes cleanly", () => {
    expect(verdict(shell("lane", { status: "running" }))).toBe("wait");
    expect(verdict(shell("lane", { status: "waiting" }))).toBe("wait");
    expect(verdict(shell("lane"))).toBe("settle");
    expect(verdict(undefined)).toBe("wait");
  });

  it("leaves a lane open that ends up needing the user or ends any way but cleanly", () => {
    expect(verdict(shell("lane", { hasActionableProposedPlan: true }))).toBe("clear");
    expect(verdict(shell("lane", { status: "failed" }))).toBe("clear");
    expect(verdict(shell("lane", { status: "interrupted" }))).toBe("clear");
  });

  it("drops the mark once the user takes the lane over or it settled some other way", () => {
    const key = sidebarThreadKey(shell("lane"));
    expect(verdict(shell("lane", { latestUserAuthoredMessageAt: AT }))).toBe("clear");
    expect(verdict(shell("lane", { pinnedAt: AT }))).toBe("clear");
    expect(verdict(shell("lane"), { placementOverrides: { [key]: "main" } })).toBe("clear");
    expect(verdict(shell("lane"), { keptKeys: new Set([key]) })).toBe("clear");
    expect(
      verdict(shell("lane", { snoozedUntil: DateTime.makeUnsafe("2026-12-03T15:00:00.000Z") })),
    ).toBe("clear");
    expect(verdict(shell("lane", { settledOverride: "settled", settledAt: AT }))).toBe("clear");
  });
});

describe("settle-when-done marks", () => {
  it("survive a restart and settle a lane that finished while the app was closed", async () => {
    const storage = memoryStorage();
    const running = shell("running", { status: "running" });
    const finished = shell("finished");
    markSettleWhenDone([running, finished], PARENT_KEY, storage);

    const settle = vi.fn(async () => ({ _tag: "Success" }));
    const apply = createSettleWhenDoneRunner(() => storage);
    await apply({
      ...context,
      marks: readSettleWhenDoneMarks(storage),
      threads: [running, finished],
      settle,
    });

    expect(settle).toHaveBeenCalledExactlyOnceWith(scopeThreadRef(env, finished.id));
    expect(Object.keys(readSettleWhenDoneMarks(storage))).toEqual([sidebarThreadKey(running)]);
  });

  it("clears a lane whose run failed without settling it", async () => {
    const storage = memoryStorage();
    const failed = shell("failed", { status: "failed" });
    markSettleWhenDone([failed], PARENT_KEY, storage);
    const settle = vi.fn(async () => ({ _tag: "Success" }));
    await createSettleWhenDoneRunner(() => storage)({
      ...context,
      marks: readSettleWhenDoneMarks(storage),
      threads: [failed],
      settle,
    });
    expect(settle).not.toHaveBeenCalled();
    expect(readSettleWhenDoneMarks(storage)).toEqual({});
  });

  it("retries a refused settle only after the lane changes", async () => {
    const storage = memoryStorage();
    const lane = shell("lane");
    markSettleWhenDone([lane], PARENT_KEY, storage);
    const settle = vi.fn(async () => ({ _tag: "Failure" }));
    const apply = createSettleWhenDoneRunner(() => storage);
    const run = (threads: EnvironmentThreadShell[]) =>
      apply({ ...context, marks: readSettleWhenDoneMarks(storage), threads, settle });

    await run([lane]);
    await run([lane]);
    expect(settle).toHaveBeenCalledTimes(1);
    await run([shell("lane", { updatedAt: DateTime.makeUnsafe("2026-12-03T12:05:00.000Z") })]);
    expect(settle).toHaveBeenCalledTimes(2);
    expect(Object.keys(readSettleWhenDoneMarks(storage))).toEqual([sidebarThreadKey(lane)]);
  });

  it("are cancelled when the user unsettles the thread whose settle made them", () => {
    const storage = memoryStorage();
    markSettleWhenDone([shell("child")], PARENT_KEY, storage);
    markSettleWhenDone([shell("grandchild")], sidebarThreadKey(shell("child")), storage);
    markSettleWhenDone([shell("other")], "bots:elsewhere", storage);

    clearSettleWhenDoneFor(PARENT_KEY, storage);
    expect(Object.keys(readSettleWhenDoneMarks(storage)).toSorted()).toEqual(
      [sidebarThreadKey(shell("grandchild")), sidebarThreadKey(shell("other"))].toSorted(),
    );
  });
});
