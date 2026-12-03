import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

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

  it("leaves the lanes alone when the parent fails to settle", async () => {
    commands.settle.mockResolvedValueOnce({ _tag: "Failure", cause: new Error("offline") });
    await useThreadActions().settleThread(parent);
    expect(settledIds(commands.settle)).toEqual(["parent"]);
  });
});
