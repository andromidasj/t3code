import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { toastManager } from "../components/ui/toast";
import { useThreadUndoNotice } from "../hooks/showThreadUndoNotice";
import { useThreadActions } from "../hooks/useThreadActions";
import { threadEnvironment } from "../state/threads";
import { markSettleWhenDone, readSettleWhenDoneMarks } from "./settleWhenDone";

const commands = vi.hoisted(() => ({ settle: vi.fn(), unsettle: vi.fn() }));
const cascade = vi.hoisted(() => ({
  children: [] as Array<{
    environmentId: string;
    id: string;
    latestRun?: { status: string };
    hasPendingUserInput?: boolean;
  }>,
}));
vi.mock("./settleCascade", () => ({
  readSettleCascade: () => cascade.children,
  readSettleCascadeVia: () => new Map(),
}));
vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  return { ...gt, useMessages: () => gt.mSource };
});
vi.mock("../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => vi.fn() }));
vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  readEnvironmentScope: () => true,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useMemo: (create: () => unknown) => create(),
  useRef: (value: unknown) => ({ current: value }),
}));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({
    navigate: vi.fn(async () => {}),
    state: { location: { href: "/" }, matches: [{ params: {} }] },
    history: { subscribe: () => () => {} },
  }),
}));
vi.mock("../hooks/useSettings", () => ({ useClientSettings: () => false }));
vi.mock("../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => async () => {} }));
vi.mock("../composerDraftStore", () => ({ useComposerDraftStore: () => vi.fn() }));
vi.mock("../lib/composerDraftUploads", () => ({ releaseComposerDraftUploads: vi.fn() }));
vi.mock("../terminalUiStateStore", () => ({ useTerminalUiStateStore: () => vi.fn() }));
vi.mock("../uiStateStore", () => ({ useUiStateStore: () => vi.fn() }));
vi.mock("../lib/announce", () => ({ announce: vi.fn(), cancelAnnouncement: vi.fn() }));
vi.mock("../lib/archivedThreadsState", () => ({ refreshArchivedThreadsForEnvironment: vi.fn() }));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  readEnvironmentServerConfigLoaded: () => true,
  readThreadShell: ({ threadId }: { readonly threadId: string }) => ({
    title: "Thread",
    projectId: "project",
    environmentId: "env",
    id: threadId,
    ...cascade.children.find((child) => child.id === threadId),
  }),
}));
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) =>
    command === threadEnvironment.settle
      ? commands.settle
      : command === threadEnvironment.unsettle
        ? commands.unsettle
        : vi.fn(),
}));

const env = EnvironmentId.make("env");
const parent = { environmentId: env, threadId: ThreadId.make("parent") };
const settledIds = (command: typeof commands.settle) =>
  command.mock.calls.map(([call]) => (call as { input: { threadId: string } }).input.threadId);

beforeEach(() => {
  vi.useFakeTimers();
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  for (const command of Object.values(commands)) {
    command.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
  }
  cascade.children = [
    { environmentId: env, id: "running-lane" },
    { environmentId: env, id: "finished-lane" },
  ];
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("settling a parent", () => {
  it("settles its background lanes too, and one Undo restores them all", async () => {
    await useThreadActions().settleThread(parent);
    expect(settledIds(commands.settle)).toEqual(["parent", "running-lane", "finished-lane"]);
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Settled", count: 3 });
    await useThreadUndoNotice.getState().notice!.undo();
    expect(settledIds(commands.unsettle).toSorted()).toEqual(
      ["finished-lane", "parent", "running-lane"].toSorted(),
    );
  });

  it("leaves open a lane that asked something while its parent's own settle was in flight", async () => {
    commands.settle.mockImplementationOnce(async () => {
      cascade.children = [
        { environmentId: env, id: "running-lane" },
        { environmentId: env, id: "finished-lane", hasPendingUserInput: true },
      ];
      return { _tag: "Success", value: undefined };
    });
    await useThreadActions().settleThread(parent);
    expect(settledIds(commands.settle)).toEqual(["parent", "running-lane"]);
  });

  it("leaves alone a lane pinned, snoozed or taken over while its parent's own settle was in flight", async () => {
    commands.settle.mockImplementationOnce(async () => {
      cascade.children = [{ environmentId: env, id: "running-lane" }];
      return { _tag: "Success", value: undefined };
    });
    await useThreadActions().settleThread(parent);
    expect(settledIds(commands.settle)).toEqual(["parent", "running-lane"]);
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Settled", count: 2 });
  });

  it("publishes one Undo only after every lane settles, so it restores the whole cascade", async () => {
    const success = { _tag: "Success", value: undefined };
    const pending: Array<() => void> = [];
    const started = Promise.withResolvers<void>();
    commands.settle.mockImplementation(({ input }: { input: { threadId: string } }) => {
      if (input.threadId === "parent") return Promise.resolve(success);
      const lane = Promise.withResolvers<typeof success>();
      pending.push(() => lane.resolve(success));
      if (pending.length === 2) started.resolve();
      return lane.promise;
    });
    const settling = useThreadActions().settleThread(parent);
    await started.promise;
    expect(useThreadUndoNotice.getState().notice).toBeNull();
    for (const finish of pending) finish();
    await settling;
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Settled", count: 3 });
    await useThreadUndoNotice.getState().notice!.undo();
    expect(settledIds(commands.unsettle).toSorted()).toEqual(
      ["finished-lane", "parent", "running-lane"].toSorted(),
    );
  });

  it("keeps lanes the server refuses open, says how many in one toast, and Undo restores the rest", async () => {
    const toasts = vi.spyOn(toastManager, "add");
    commands.settle.mockImplementation(({ input }: { input: { threadId: string } }) =>
      Promise.resolve(
        input.threadId === "running-lane"
          ? AsyncResult.failure(Cause.fail(new Error("still running")))
          : { _tag: "Success", value: undefined },
      ),
    );
    await useThreadActions().settleThread(parent);
    expect(toasts).toHaveBeenCalledTimes(1);
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Settled", count: 2 });
    await useThreadUndoNotice.getState().notice!.undo();
    expect(settledIds(commands.unsettle).toSorted()).toEqual(["finished-lane", "parent"]);
    toasts.mockRestore();
  });

  it("leaves a running lane running, marks it to settle when done, and Undo cancels the mark", async () => {
    const toasts = vi.spyOn(toastManager, "add");
    cascade.children = [
      { environmentId: env, id: "running-lane", latestRun: { status: "running" } },
      { environmentId: env, id: "finished-lane" },
    ];
    await useThreadActions().settleThread(parent);
    expect(settledIds(commands.settle)).toEqual(["parent", "finished-lane"]);
    expect(Object.keys(readSettleWhenDoneMarks())).toEqual(["env:running-lane"]);
    expect(toasts).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "1 still running. It'll settle when done." }),
    );
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Settled", count: 2 });
    await useThreadUndoNotice.getState().notice!.undo();
    expect(readSettleWhenDoneMarks()).toEqual({});
    toasts.mockRestore();
  });

  it("cancels the marks when the user unsettles the parent later", async () => {
    cascade.children = [
      { environmentId: env, id: "running-lane", latestRun: { status: "running" } },
    ];
    const actions = useThreadActions();
    await actions.settleThread(parent);
    expect(Object.keys(readSettleWhenDoneMarks())).toEqual(["env:running-lane"]);
    await actions.unsettleThread(parent);
    expect(readSettleWhenDoneMarks()).toEqual({});
  });

  it("settles a finished marked lane quietly, marking its running lanes under the same owners", async () => {
    const toasts = vi.spyOn(toastManager, "add");
    cascade.children = [
      { environmentId: env, id: "running-grandchild", latestRun: { status: "running" } },
      { environmentId: env, id: "finished-grandchild", latestRun: { status: "completed" } },
      { environmentId: env, id: "failed-grandchild", latestRun: { status: "failed" } },
      {
        environmentId: env,
        id: "asking-grandchild",
        latestRun: { status: "completed" },
        hasPendingUserInput: true,
      },
    ];
    const lane = { environmentId: env, threadId: ThreadId.make("lane") };
    markSettleWhenDone([{ environmentId: env, id: lane.threadId }], () => ["env:parent"]);
    await useThreadActions().settleFinishedLane(lane, ["env:parent"]);
    expect(settledIds(commands.settle)).toEqual(["lane", "finished-grandchild"]);
    expect(readSettleWhenDoneMarks()).toEqual({
      "env:lane": { environmentId: env, threadId: "lane", ownerKeys: ["env:parent"] },
      "env:running-grandchild": {
        environmentId: env,
        threadId: "running-grandchild",
        ownerKeys: ["env:parent", "env:lane"],
      },
    });
    expect(useThreadUndoNotice.getState().notice).toBeNull();
    expect(toasts).not.toHaveBeenCalled();
    toasts.mockRestore();
  });

  it("still cancels a grandchild's mark when the user unsettles the parent after its lane settled", async () => {
    cascade.children = [{ environmentId: env, id: "lane", latestRun: { status: "running" } }];
    const actions = useThreadActions();
    await actions.settleThread(parent);
    cascade.children = [{ environmentId: env, id: "grandchild", latestRun: { status: "running" } }];
    await actions.settleFinishedLane(
      { environmentId: env, threadId: ThreadId.make("lane") },
      readSettleWhenDoneMarks()["env:lane"]!.ownerKeys,
    );
    expect(Object.keys(readSettleWhenDoneMarks())).toEqual(["env:lane", "env:grandchild"]);
    await actions.unsettleThread(parent);
    expect(readSettleWhenDoneMarks()).toEqual({});
  });

  it("marks nothing new when the user unsettles an owner while a lane's settle is in flight", async () => {
    cascade.children = [{ environmentId: env, id: "lane", latestRun: { status: "running" } }];
    const actions = useThreadActions();
    await actions.settleThread(parent);
    cascade.children = [{ environmentId: env, id: "grandchild", latestRun: { status: "running" } }];
    const pending = Promise.withResolvers<{ _tag: string; value: undefined }>();
    commands.settle.mockReturnValueOnce(pending.promise);
    const finishing = actions.settleFinishedLane(
      { environmentId: env, threadId: ThreadId.make("lane") },
      ["env:parent"],
    );
    await actions.unsettleThread(parent);
    pending.resolve({ _tag: "Success", value: undefined });
    await finishing;
    expect(readSettleWhenDoneMarks()).toEqual({});
  });

  it("marks nothing new when the user unsettles an owner while a grandchild's settle is in flight", async () => {
    const actions = useThreadActions();
    markSettleWhenDone([{ environmentId: env, id: ThreadId.make("lane") }], () => ["env:parent"]);
    cascade.children = [
      { environmentId: env, id: "running-grandchild", latestRun: { status: "running" } },
      { environmentId: env, id: "finished-grandchild", latestRun: { status: "completed" } },
    ];
    const pending = Promise.withResolvers<{ _tag: string; value: undefined }>();
    const started = Promise.withResolvers<void>();
    commands.settle.mockImplementation(({ input }: { input: { threadId: string } }) => {
      if (input.threadId !== "finished-grandchild") {
        return Promise.resolve({ _tag: "Success", value: undefined });
      }
      started.resolve();
      return pending.promise;
    });
    const finishing = actions.settleFinishedLane(
      { environmentId: env, threadId: ThreadId.make("lane") },
      ["env:parent"],
    );
    await started.promise;
    await actions.unsettleThread(parent);
    pending.resolve({ _tag: "Success", value: undefined });
    await finishing;
    expect(readSettleWhenDoneMarks()).toEqual({});
  });

  it("never asks the server to settle a lane waiting on the user, and says it stayed open", async () => {
    const toasts = vi.spyOn(toastManager, "add");
    cascade.children = [
      { environmentId: env, id: "asking-lane", hasPendingUserInput: true },
      { environmentId: env, id: "finished-lane" },
    ];
    await useThreadActions().settleThread(parent);
    expect(settledIds(commands.settle)).toEqual(["parent", "finished-lane"]);
    expect(toasts).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "1 background thread stayed open" }),
    );
    toasts.mockRestore();
  });

  it("settles only the lanes for a hidden parent's row, once each, in one Undo", async () => {
    await useThreadActions().settleBackgroundLanes(parent);
    expect(settledIds(commands.settle)).toEqual(["running-lane", "finished-lane"]);
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Settled", count: 2 });
  });

  it("leaves the lanes alone when the parent fails to settle", async () => {
    commands.settle.mockResolvedValueOnce({ _tag: "Failure", cause: new Error("offline") });
    await useThreadActions().settleThread(parent);
    expect(settledIds(commands.settle)).toEqual(["parent"]);
  });
});
