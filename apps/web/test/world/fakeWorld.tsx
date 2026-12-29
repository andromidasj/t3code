// Opens the app on the synthetic world (worldThreads.ts, worldBoard.ts) through the in-process
// fake environment. The test file mocks client-runtime's connection driver, as
// RedesignShots.browser.test.tsx does.
import { createMemoryHistory } from "@tanstack/react-router";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import { expect, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { useComposerDraftStore } from "~/composerDraftStore";
import { resetAnswerOnce } from "~/fork/answerOnce";
import { __isBoardReadingForTests, __resetBoardDataForTests } from "~/fork/boardData";
import { DEFAULT_FORK_SETTINGS, updateForkSettings, type InboxLayout } from "~/fork/forkSettings";
import { useInboxUiStore } from "~/fork/inboxUiStore";
import { resetLauncherCache } from "~/fork/useLaunchedLanes";
import { resetLaneOwners } from "~/fork/workstreamOwnerStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { setAppearanceMode } from "~/hooks/useTheme";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentCatalog } from "~/connection/catalog";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  launchedLaneWithHistory,
  switchOnMachine,
  threadWithHistory,
  type FakeThread,
} from "../fakeEnvironment";
import { acceptAttachmentUploads, declareBoard } from "../inbox";
import { act, render } from "../render";
import { worldBoard, worldSpaces, type WorldSpaceId } from "./worldBoard.ts";
import {
  WORLD_PROJECTS,
  WORLD_THREADS,
  worldTurns,
  type WorldPullRequest,
  type WorldThread,
} from "./worldThreads.ts";

const MINUTE = 60_000;
const CLAUDE = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-4-6",
};

const utc = (ms: number) => DateTime.makeUnsafe(ms);
const iso = (ms: number) => new Date(ms).toISOString();

type Shell = OrchestrationV2ThreadShell;

function pullRequestLink(
  pullRequest: WorldPullRequest,
  at: number,
): NonNullable<Shell["pullRequests"]>[number] {
  const { repository, number, state } = pullRequest;
  return {
    host: "github.com",
    repository,
    number,
    url: `https://github.com/${repository}/pull/${number}`,
    source: "created",
    ...(pullRequest.reviewed ? { reviewTarget: true } : {}),
    linkedAt: iso(at),
    stack: null,
    snapshot: {
      state,
      title: pullRequest.title,
      headBranch: `feature/${number}`,
      baseBranch: "main",
      isDraft: pullRequest.draft === true,
      updatedAt: iso(at),
      syncedAt: iso(at),
      ...(state === "merged" ? { mergedAt: iso(at) } : {}),
      ...(state === "closed" ? { closedAt: iso(at) } : {}),
      additions: pullRequest.additions,
      deletions: pullRequest.deletions,
      changedFiles: Math.ceil((pullRequest.additions + pullRequest.deletions) / 60),
      reviewDecision: pullRequest.review ?? null,
      checksState: pullRequest.checks,
      mergeability: pullRequest.conflicting ? "conflicting" : "mergeable",
    },
  };
}

/** What `approval` and `question` threads wait on: the request, its card and the shell's summary. */
function pendingRequest(world: WorldThread, thread: FakeThread, at: number) {
  const approval = world.state === "approval";
  const requestId = RuntimeRequestId.make(`${world.id}-request`);
  const nodeId = NodeId.make(`${world.id}-node`);
  const kind = approval ? ("command" as const) : ("user_input" as const);
  const createdAt = utc(at);
  const base = {
    id: TurnItemId.make(`${world.id}-request-item`),
    threadId: thread.id,
    runId: thread.runs.at(-1)?.id ?? null,
    nodeId,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: thread.items.length,
    status: "waiting" as const,
    title: null,
    startedAt: createdAt,
    completedAt: null,
    updatedAt: createdAt,
  };
  const item: OrchestrationV2TurnItem = approval
    ? {
        ...base,
        type: "approval_request",
        requestId,
        requestKind: "command",
        prompt: world.waitsOn ?? "npm run build",
      }
    : {
        ...base,
        type: "user_input_request",
        requestId,
        questions: [
          {
            id: "answer",
            header: "Question",
            question: world.waitsOn ?? "Which one first?",
            required: true,
            allowCustomAnswer: true,
            options: [
              { label: "Yes, go ahead", value: "yes", description: "The usual way" },
              { label: "No, keep it as it is", value: "no", description: "" },
            ],
          },
        ],
      };
  const request: OrchestrationV2ThreadProjection["runtimeRequests"][number] = {
    id: requestId,
    nodeId,
    providerTurnId: null,
    nativeRequestRef: null,
    kind,
    status: "pending",
    responseCapability: { type: "live", providerSessionId: ProviderSessionId.make("active") },
    createdAt,
    resolvedAt: null,
  };
  return {
    items: [...thread.items, item],
    runtimeRequests: [request],
    pendingRuntimeRequest: { id: requestId, kind, createdAt, blocking: true },
  } satisfies Partial<FakeThread>;
}

/** A world thread as the fake environment serves it, with the shell a stock 0.1.18 server sends. */
export function fakeWorldThread(world: WorldThread, now: number): FakeThread {
  const at = now - world.minutesAgo * MINUTE;
  const turns = worldTurns(world);
  const history =
    world.model === "claude"
      ? threadWithHistory(world.id, turns.length, CLAUDE)
      : threadWithHistory(world.id, turns.length);
  // Turns end when the thread last moved, each ten minutes apart and four long.
  const turnAt = (turn: number) => at - (turns.length - 1 - turn) * 10 * MINUTE;
  const items = history.items.map((item, index): OrchestrationV2TurnItem => {
    const turn = Math.floor(index / 2);
    const user = item.type === "user_message";
    const said = utc(user ? turnAt(turn) - 4 * MINUTE : turnAt(turn));
    const times = { startedAt: said, completedAt: said, updatedAt: said };
    if (user) return { ...item, ...times, text: turns[turn]!.user };
    return item.type === "assistant_message"
      ? { ...item, ...times, text: turns[turn]!.assistant }
      : item;
  });
  const open = ["working", "approval", "question"].includes(world.state);
  const waiting = open && world.state !== "working";
  const runs = history.runs.map((run, turn) => {
    const last = turn === turns.length - 1;
    return {
      ...run,
      requestedAt: utc(turnAt(turn) - 4 * MINUTE),
      startedAt: utc(turnAt(turn) - 4 * MINUTE),
      completedAt: last && open ? null : utc(turnAt(turn)),
      status: !last
        ? ("completed" as const)
        : waiting
          ? ("waiting" as const)
          : open
            ? ("running" as const)
            : world.state === "failed"
              ? ("failed" as const)
              : ("completed" as const),
    };
  });
  const launch = world.launchedBy
    ? launchedLaneWithHistory(world.id, ThreadId.make(world.launchedBy)).items[0]!
    : null;
  const thread: FakeThread = {
    ...history,
    title: world.title,
    projectId: ProjectId.make(WORLD_PROJECTS[world.project].id),
    officialShell: true,
    activeAt: iso(at),
    runs,
    items:
      launch?.type === "user_message"
        ? [{ ...launch, text: `${world.title}. Report back when it is done.` }, ...items]
        : items,
    ...(world.parent ? { delegatedTaskOf: ThreadId.make(world.parent) } : {}),
    ...(world.launchedBy ? { launchedBy: ThreadId.make(world.launchedBy) } : {}),
    ...(open ? { working: waiting ? ("waiting" as const) : ("running" as const) } : {}),
    ...(world.state === "settled" ? { settledAt: iso(at) } : {}),
    ...(world.pullRequests
      ? { pullRequests: world.pullRequests.map((entry) => pullRequestLink(entry, at)) }
      : {}),
  };
  const unseen = world.state === "reply" || world.state === "failed";
  return {
    ...thread,
    ...(waiting ? pendingRequest(world, thread, at) : {}),
    shell: {
      createdAt: utc(at - turns.length * 10 * MINUTE - 60 * MINUTE),
      latestUserMessageAt: utc(at - 4 * MINUTE),
      lastVisitedAt: utc(unseen ? at - 3 * MINUTE : at + MINUTE / 2),
      latestRunRequestedAt: utc(at - 4 * MINUTE),
      latestRunStartedAt: utc(at - 4 * MINUTE),
      latestRunCompletedAt: open ? null : utc(at),
      branch: world.branch ?? "main",
      ...(world.pinned ? { pinnedAt: utc(at) } : {}),
      ...(world.state === "failed"
        ? { status: "failed" as const, lastError: "The command ran out of time after 10 minutes." }
        : {}),
      ...(world.state === "snoozed"
        ? { snoozedAt: utc(at), snoozedUntil: utc(now + 14 * 60 * MINUTE) }
        : {}),
    },
  };
}

export interface OpenWorldOptions {
  readonly space?: WorldSpaceId;
  readonly appearance?: "light" | "dark";
  readonly layout?: InboxLayout;
  readonly width?: number;
  readonly height?: number;
  /** Changes the world's threads first: drop some, or add one built with `fakeWorldThread`. */
  readonly threads?: (threads: ReadonlyArray<FakeThread>) => ReadonlyArray<FakeThread>;
  /** Connects the second machine too. */
  readonly workshop?: boolean;
  /** Changes the Board first. */
  readonly board?: (board: ReturnType<typeof worldBoard>) => unknown;
  /** Commands left unanswered until `acceptPendingCommand`. */
  readonly holdCommand?: NonNullable<Parameters<typeof installFakeEnvironment>[1]>["holdCommand"];
}

/** The app at `path` on the synthetic world, as a device that uses it daily: three Spaces, Inbox mode. */
export async function openWorld(path: string, options: OpenWorldOptions = {}) {
  const now = Date.now();
  const stack = new AsyncDisposableStack();
  const threads = WORLD_THREADS.map((thread) => fakeWorldThread(thread, now));
  stack.use(
    installFakeEnvironment(options.threads?.(threads) ?? threads, {
      acceptCommands: true,
      ...(options.holdCommand ? { holdCommand: options.holdCommand } : {}),
      projects: Object.values(WORLD_PROJECTS).map(({ id, title }) => ({
        id: ProjectId.make(id),
        title,
      })),
      providers: [CODEX_PROVIDER, CLAUDE_PROVIDER],
    }),
  );
  const board = worldBoard(ENVIRONMENT_ID, now);
  const served = options.board?.(board) ?? board;
  stack.use(declareBoard(() => (typeof served === "function" ? served() : served)));
  stack.use(acceptAttachmentUploads());
  __resetBoardDataForTests();
  resetLauncherCache();
  // What an earlier test left on this device.
  localStorage.removeItem("chat_thread_sidebar_open");
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("t3code:fork:") && key !== "t3code:fork:settings:v1") {
      localStorage.removeItem(key);
    }
  }
  resetLaneOwners();
  resetAnswerOnce();
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  useInboxUiStore.setState({
    expandedKey: null,
    spaceReturn: null,
    sentNotice: null,
    searches: {},
    splitMaximized: false,
    splitLast: null,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  setAppearanceMode(options.appearance ?? "light");
  updateForkSettings({
    ...DEFAULT_FORK_SETTINGS,
    inboxLayout: options.layout ?? DEFAULT_FORK_SETTINGS.inboxLayout,
    spaces: worldSpaces(ENVIRONMENT_ID),
    defaultSpaceId: "harbour",
    activeSpaceId: options.space ?? "harbour",
  });
  stack.defer(() => {
    updateForkSettings({ ...DEFAULT_FORK_SETTINGS, spacesEnabled: false });
    useRightPanelStore.setState({ byThreadKey: {} });
    setAppearanceMode("system");
  });
  await page.viewport(options.width ?? 1440, options.height ?? 900);
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  stack.defer(() => act(() => router.history.push("/")));
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  stack.defer(() =>
    vi.waitFor(() => expect(__isBoardReadingForTests()).toBe(false), { timeout: 5000 }),
  );
  if (options.workshop) stack.use(await connectWorkshop());
  return { router, now, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

/** A second machine, connected until disposed; `machine` on a thread puts it there. */
export const WORKSHOP = EnvironmentId.make("environment-workshop");
export async function connectWorkshop(): Promise<AsyncDisposable> {
  switchOnMachine(WORKSHOP);
  const at = { environmentId: WORKSHOP, connectionId: "workshop", label: "Workshop" };
  await runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget(at),
      profile: new BearerConnectionProfile({
        ...at,
        httpBaseUrl: "https://workshop.example",
        wsBaseUrl: "wss://workshop.example",
      }),
      credential: new BearerConnectionCredential({ token: "test-token" }),
    }),
    { reportFailure: false },
  );
  return {
    [Symbol.asyncDispose]: async () => {
      await runAtomCommand(appAtomRegistry, environmentCatalog.remove, WORKSHOP, {
        reportFailure: false,
      });
    },
  };
}

/** A world thread's route. */
export const worldThreadPath = (id: string) => `/${ENVIRONMENT_ID}/${id}`;
