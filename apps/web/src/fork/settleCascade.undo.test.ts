import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { toastManager } from "../components/ui/toast";
import { useThreadUndoNotice } from "../hooks/showThreadUndoNotice";
import { useThreadActions } from "../hooks/useThreadActions";
import { threadEnvironment } from "../state/threads";

const commands = vi.hoisted(() => ({ settle: vi.fn(), unsettle: vi.fn() }));
const cascade = vi.hoisted(() => ({
  children: [] as Array<{ environmentId: string; id: string }>,
}));
vi.mock("./settleCascade", () => ({ readSettleCascade: () => cascade.children }));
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
  readThreadShell: () => ({ title: "Thread", projectId: "project", environmentId: "env" }),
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
