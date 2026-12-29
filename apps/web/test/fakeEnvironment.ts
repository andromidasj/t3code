// An in-process environment for app render scenarios: a fetch stub for its HTTP API and a
// session that answers the shell, thread and config subscriptions from fixtures. Other RPCs
// stay pending so nothing retries on timers. Everything above the wire is the app's own.
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import type { VcsStatusStreamEvent } from "@t3tools/contracts/git";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  OrchestrationV2DispatchCommandError,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS, WsRpcGroup } from "@t3tools/contracts/rpc";
import { ServerConfig } from "@t3tools/contracts/server";
import type { TerminalMetadataStreamEvent } from "@t3tools/contracts/terminal";
import type {
  ConnectionAttemptError,
  ConnectionCatalogEntry,
  EnvironmentConnectionLease,
  RouteCheck,
} from "@t3tools/client-runtime/connection";
import type { WsRpcProtocolClient } from "@t3tools/client-runtime/rpc";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { APP_VERSION } from "~/branding";
// Not from client-runtime/connection, whose driver the suites mock with this file: loading it from
// here waits on that mock forever.
import { ConnectionTransientError } from "../../../packages/client-runtime/src/connection/model.ts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as RpcSchema from "effect/rpc/RpcSchema";

export const ENVIRONMENT_ID = EnvironmentId.make("environment-render");
export const PROJECT_ID = ProjectId.make("project-render");
const CODEX = ProviderInstanceId.make("codex");
const MODEL = { instanceId: CODEX, model: "gpt-5.4" };
const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
// After the last visit, so the wake is unseen.
const WOKE_AT = DateTime.makeUnsafe("2026-03-17T20:12:28.000Z");

const descriptor = {
  environmentId: ENVIRONMENT_ID,
  label: "Render scenarios",
  platform: { os: "linux", arch: "x64" },
  // A matching version, since a mismatch adds an update banner a typical user never sees.
  serverVersion: APP_VERSION,
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {
    repositoryIdentity: true,
    sideChats: true,
    freshContext: true,
    worktreeLaunchWithoutBaseRef: true,
    fileAttachments: { maxUploadBytes: 10_000_000 },
    threadStop: true,
  },
};
const auth = {
  policy: "loopback-browser",
  bootstrapMethods: ["one-time-token"],
  sessionMethods: ["browser-session-cookie"],
  sessionCookieName: "t3_session",
};

const readyProvider = (
  instanceId: string,
  driver: string,
  models: ReadonlyArray<{ readonly slug: string; readonly name: string }>,
) => ({
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-03-17T19:12:28.000Z",
  models: models.map((model) => ({ ...model, isCustom: false, capabilities: null })),
});
export const CODEX_PROVIDER = readyProvider(CODEX, "codex", [
  { slug: "gpt-5.4", name: "GPT-5.4" },
  { slug: "gpt-5.5", name: "GPT-5.5" },
]);
export const CLAUDE_PROVIDER = {
  ...readyProvider("claudeAgent", "claudeAgent", [
    { slug: "claude-opus-4-6", name: "Claude Opus 4.6" },
  ]),
  slashCommands: [{ name: "compact" }],
};

const decodeServerConfig = Schema.decodeUnknownSync(ServerConfig);
const makeServerConfig = (
  providers: ReadonlyArray<unknown>,
  supportsIssues = false,
  settings: Record<string, unknown> = {},
  scratchWorkspaceRoot?: string,
): ServerConfig => ({
  ...decodeServerConfig({
    environment: {
      ...descriptor,
      capabilities: { ...descriptor.capabilities, issues: supportsIssues },
    },
    auth,
    cwd: "/workspace/render",
    ...(scratchWorkspaceRoot !== undefined ? { scratchWorkspaceRoot } : {}),
    keybindingsConfigPath: "/workspace/.t3/keybindings.json",
    keybindings: [],
    issues: [],
    providers,
    availableEditors: [],
    observability: {
      logsDirectoryPath: "/workspace/.t3/logs",
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
    },
    settings,
    threadSnapshotPagination: true,
    threadResumeCompletionMarker: true,
    shellResumeCompletionMarker: true,
  }),
  keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
});
let baseServerConfig = makeServerConfig([CODEX_PROVIDER]);
// A server only leaves threads out of the shell when it serves their families.
const serverConfig = (): ServerConfig =>
  threads.some((thread) => thread.olderSettled)
    ? { ...baseServerConfig, shellThreadFamilies: true }
    : baseServerConfig;

const project: OrchestrationProjectShell = {
  id: PROJECT_ID,
  title: "render",
  workspaceRoot: "/workspace/render",
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-03-17T19:12:28.000Z",
  updatedAt: "2026-03-17T19:12:28.000Z",
};

const base = (threadId: ThreadId, runId: RunId, id: string, ordinal: number) => ({
  id: TurnItemId.make(id),
  threadId,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: AT,
  completedAt: AT,
  updatedAt: AT,
});

function userItem(threadId: ThreadId, runId: RunId, id: string, ordinal: number, text: string) {
  return {
    ...base(threadId, runId, id, ordinal),
    type: "user_message",
    messageId: MessageId.make(id),
    text,
    attachments: [],
    inputIntent: "turn_start",
    createdBy: "user",
    creationSource: "web",
  } satisfies OrchestrationV2TurnItem;
}

function assistantItem(
  threadId: ThreadId,
  runId: RunId,
  id: string,
  ordinal: number,
  text: string,
  streaming = false,
) {
  return {
    ...base(threadId, runId, id, ordinal),
    type: "assistant_message",
    messageId: MessageId.make(id),
    text,
    streaming,
    ...(streaming ? { status: "running" as const, completedAt: null } : {}),
  } satisfies OrchestrationV2TurnItem;
}

function run(
  threadId: ThreadId,
  id: RunId,
  ordinal: number,
  userMessageId: string,
  modelSelection: ModelSelection = MODEL,
) {
  return {
    id,
    threadId,
    ordinal,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(userMessageId),
    rootNodeId: null,
    activeAttemptId: null,
    status: "completed",
    requestedAt: AT,
    startedAt: AT,
    completedAt: AT,
    checkpointId: null,
    contextHandoffId: null,
  } satisfies OrchestrationV2Run;
}

export interface FakeThread {
  /** Makes this a side chat of that thread. */
  readonly sideChatOf?: ThreadId;
  /** Makes this a subagent the provider started under that thread, which takes no messages. */
  readonly providerSubagentOf?: ThreadId;
  /** Makes this an older settled thread the shell leaves out; only its family read returns it. */
  readonly olderSettled?: true;
  /** Makes this a thread whose snooze has ended, which the sidebar marks Woke until it is visited. */
  readonly woke?: true;
  /** Makes this a thread deleted on the server: the shell leaves it out and its detail says so. */
  readonly deleted?: true;
  /** Holds its detail's snapshot until this settles, as a cold remote thread's comes late. */
  readonly detailHeld?: Promise<void>;
  /** Makes its latest run finish after the last visit, so its reply reads as unseen. */
  readonly unseenReply?: true;
  /** Makes its latest run still open: generating, or waiting on another thread. */
  readonly working?: "running" | "waiting";
  /**
   * Makes this a lane a bot launched over MCP from that thread in this environment: no parent in
   * its lineage, only a first message (`turn-item:message:<id>`) whose sender names the launcher.
   */
  readonly launchedBy?: ThreadId | undefined;
  /** When it last moved (an ISO time), instead of the fixtures' shared time. */
  readonly activeAt?: string;
  /** Makes this a lane an agent delegated from that thread with `delegate_task`. */
  readonly delegatedTaskOf?: ThreadId;
  /** Makes this a thread settled at that ISO time, still in the shell. */
  readonly settledAt?: string;
  /** The machine that holds it, once a test registers a second one; the first otherwise. */
  readonly machine?: EnvironmentId;
  readonly id: ThreadId;
  readonly title: string;
  /** Defaults to the render project. */
  readonly projectId?: ProjectId;
  /** Defaults to GPT-5.4 on Codex. */
  readonly modelSelection?: ModelSelection;
  /** The first is the thread's active provider thread. */
  readonly providerThreads?: ReadonlyArray<OrchestrationV2ProviderThread>;
  readonly issues?: OrchestrationV2ThreadShell["issues"];
  readonly pullRequests?: OrchestrationV2ThreadShell["pullRequests"];
  /** Makes this a thread a linked environment's agent started, delegated from that thread. */
  readonly linkOrigin?: OrchestrationV2ThreadShell["linkOrigin"];
  readonly delegatedFrom?: OrchestrationV2ThreadShell["delegatedFrom"];
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly runtimeRequests?: OrchestrationV2ThreadProjection["runtimeRequests"];
  /** The request its shell says it waits on, as the sidebar's Input and Approval badges read it. */
  readonly pendingRuntimeRequest?: OrchestrationV2ThreadShell["pendingRuntimeRequest"];
  /** Its shell as an official server sends it: no ordered `pendingRequests`. */
  readonly officialShell?: boolean;
  /** Plan mode, whose active proposed plan (in `plans`) waits on the user's review. */
  readonly interactionMode?: OrchestrationV2ThreadShell["interactionMode"];
  readonly plans?: OrchestrationV2ThreadProjection["plans"];
  /** The last error its provider session reports. */
  readonly sessionError?: string;
  /** Fields its shell carries instead of the ones above give it. */
  readonly shell?: Partial<OrchestrationV2ThreadShell>;
}

/**
 * A lane `launcher` launched over MCP: its first item is the launch message naming the launcher,
 * at the id the server gives message `messageId` (`t3_thread_launch`'s is the thread's own), then
 * its history.
 */
export function launchedLaneWithHistory(
  name: string,
  launcher: ThreadId,
  messageId: string = name,
): FakeThread {
  const thread = threadWithHistory(name, 1);
  const launch = {
    ...base(
      thread.id,
      thread.runs[0]!.id,
      `turn-item:message:${encodeURIComponent(messageId)}`,
      -1,
    ),
    type: "user_message",
    messageId: MessageId.make(messageId),
    text: "Brief",
    attachments: [],
    inputIntent: "turn_start",
    createdBy: "agent",
    creationSource: "mcp",
    senderThreadId: launcher,
  } satisfies OrchestrationV2TurnItem;
  return { ...thread, launchedBy: launcher, items: [launch, ...thread.items] };
}

/**
 * A long job's run as a desk's Board publishes it in `desks[i].runs` (bot-desk RUNS.md), owned by
 * `owner` here: a build halfway through its steps, logging events as it goes.
 */
export function fakeBoardRun(
  id: string,
  owner: ThreadId,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const at = (minute: number) => `2026-03-17T19:${String(minute).padStart(2, "0")}:00.000Z`;
  return {
    id,
    title: "Nightly build",
    desk: "studio",
    space: null,
    domain: null,
    goal: "Ship a signed build to the beta channel.",
    host: "build-mac",
    status: "running",
    steps: [
      { name: "Fetch", status: "done", startedAt: at(0), endedAt: at(2), summary: "Pulled main" },
      { name: "Compile", status: "running", startedAt: at(2), endedAt: null, summary: null },
      { name: "Sign", status: "pending", startedAt: null, endedAt: null, summary: null },
    ],
    current: 1,
    events: [1, 2, 3, 4, 5, 6].map((n) => ({
      at: at(2 + n),
      text: `Compiled ${n * 10}%`,
      step: "Compile",
    })),
    lastEvent: { at: at(8), text: "Compiled 60%" },
    heartbeatAt: at(8),
    startedAt: at(0),
    slowAfterMin: 45,
    stallAfterMin: 5,
    updatedAt: at(8),
    environmentId: ENVIRONMENT_ID,
    threadId: owner,
    thread: `t3-thread://v2/${ENVIRONMENT_ID}/${owner}`,
    state: "running",
    stateSince: at(0),
    idleSince: null,
    nudgedAt: null,
    askId: null,
    note: null,
    checkedAt: at(8),
    ...overrides,
  };
}

/** A project as a desk's Board publishes it in `desks[i].projects` (bot-desk BOARD.md). */
export function fakeBoardProject(
  name: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    name,
    thread: "",
    priority: "2",
    due: "",
    next: "Draft the next step",
    verified: null,
    chunks: [
      { title: "Outline", state: "done", note: "" },
      { title: "Draft", state: "active", note: "" },
      { title: "Review", state: "todo", note: "" },
    ],
    waiting: null,
    pinned: false,
    linear: null,
    updatedAt: "2026-03-17T12:00:00-05:00",
    ...overrides,
  };
}

/** A thread of `turns` user prompts, each answered in markdown with a list and inline code. */
export function threadWithHistory(
  name: string,
  turns: number,
  modelSelection: ModelSelection = MODEL,
): FakeThread {
  const id = ThreadId.make(name);
  const runs: OrchestrationV2Run[] = [];
  const items: OrchestrationV2TurnItem[] = [];
  for (let turn = 0; turn < turns; turn++) {
    const runId = RunId.make(`${name}-run-${turn}`);
    runs.push(run(id, runId, turn + 1, `${name}-user-${turn}`, modelSelection));
    items.push(
      userItem(id, runId, `${name}-user-${turn}`, turn * 2, `${name}: question ${turn}`),
      assistantItem(
        id,
        runId,
        `${name}-assistant-${turn}`,
        turn * 2 + 1,
        `Answer ${turn} for ${name}.\n\n- checked \`Sidebar.tsx\`\n- ran the tests\n\n` +
          "The width is now `clamp(next, MIN_WIDTH, MAX_WIDTH)`, so the layout no longer jumps.",
      ),
    );
  }
  return { id, title: `Thread ${name}`, modelSelection, runs, items };
}

const parentOf = (thread: FakeThread) =>
  thread.sideChatOf ?? thread.providerSubagentOf ?? thread.delegatedTaskOf;

/**
 * The shell's pending set, as the server builds it: waiting secret and link cards and pending
 * runtime requests (a fixture's runtime record of a card counts once), oldest first.
 */
function pendingRequestsOf(
  thread: FakeThread,
): Pick<OrchestrationV2ThreadShell, "pendingRequests"> {
  const cards = thread.items.flatMap((item) =>
    (item.type === "secret_request" || item.type === "link_request") && item.status === "waiting"
      ? [
          {
            id: RuntimeRequestId.make(item.id),
            kind: item.type === "secret_request" ? ("secret" as const) : ("link" as const),
            at: DateTime.formatIso(item.startedAt ?? item.updatedAt),
          },
        ]
      : [],
  );
  const cardIds = new Set<string>(cards.map((card) => card.id));
  const entries = [
    ...cards,
    ...(thread.runtimeRequests ?? []).flatMap((request) =>
      request.status === "pending" && !cardIds.has(request.id)
        ? [{ id: request.id, kind: request.kind, at: DateTime.formatIso(request.createdAt) }]
        : [],
    ),
  ].toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
  return entries.length === 0 ? {} : { pendingRequests: entries };
}

export function shellOf(thread: FakeThread): OrchestrationV2ThreadShell {
  const latest = thread.runs.at(-1);
  const modelSelection = thread.modelSelection ?? MODEL;
  const activeAt = thread.activeAt === undefined ? AT : DateTime.makeUnsafe(thread.activeAt);
  const agentLane = thread.providerSubagentOf !== undefined || thread.delegatedTaskOf !== undefined;
  return {
    id: thread.id,
    projectId: thread.projectId ?? PROJECT_ID,
    title: thread.title,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: thread.interactionMode ?? "default",
    branch: "main",
    worktreePath: null,
    activeProviderThreadId: thread.providerThreads?.[0]?.id ?? null,
    ...(thread.issues === undefined ? {} : { issues: thread.issues }),
    ...(thread.pullRequests === undefined ? {} : { pullRequests: thread.pullRequests }),
    ...(thread.linkOrigin === undefined ? {} : { linkOrigin: thread.linkOrigin }),
    ...(thread.delegatedFrom === undefined ? {} : { delegatedFrom: thread.delegatedFrom }),
    lineage: {
      rootThreadId: parentOf(thread) ?? thread.id,
      parentThreadId: parentOf(thread) ?? null,
      relationshipToParent: agentLane ? "subagent" : null,
      ...(thread.sideChatOf ? { sideChat: true } : {}),
    },
    forkedFrom: null,
    createdBy: agentLane || thread.launchedBy !== undefined ? "agent" : "user",
    creationSource: thread.providerSubagentOf
      ? "provider"
      : thread.delegatedTaskOf || thread.launchedBy !== undefined
        ? "mcp"
        : "web",
    latestRunId: latest?.id ?? null,
    activeRunId: thread.working && latest ? latest.id : null,
    // Idle reads as waiting on the user, which shows a per-second duration in the sidebar.
    status: thread.working ?? (latest ? "completed" : "idle"),
    ...(thread.working ? { latestRunStartedAt: activeAt, latestRunCompletedAt: null } : {}),
    pendingRuntimeRequest: thread.pendingRuntimeRequest ?? null,
    ...(thread.officialShell ? {} : pendingRequestsOf(thread)),
    latestVisibleMessage: null,
    latestUserMessageAt: AT,
    hasActionableProposedPlan: (thread.plans ?? []).some(
      (plan) => plan.kind === "proposed_plan" && plan.status === "active",
    ),
    itemCount: thread.items.length,
    visibleItemCount: thread.items.length,
    createdAt: AT,
    updatedAt: activeAt,
    archivedAt: null,
    settledOverride: thread.olderSettled || thread.settledAt ? "settled" : null,
    settledAt: thread.settledAt
      ? DateTime.makeUnsafe(thread.settledAt)
      : thread.olderSettled
        ? AT
        : null,
    lastVisitedAt: AT,
    deletedAt: null,
    ...(thread.woke ? { snoozedAt: AT, snoozedUntil: WOKE_AT } : {}),
    ...(thread.unseenReply ? { latestRunCompletedAt: WOKE_AT } : {}),
    ...thread.shell,
  };
}

/** The projection the fake environment serves for `thread`. */
export function projectionOf(thread: FakeThread): OrchestrationV2ThreadProjection {
  const shell = shellOf(thread);
  const visibleTurnItems: OrchestrationV2ProjectedTurnItem[] = thread.items.map(
    (item, position) => ({
      position,
      visibility: "local",
      sourceThreadId: thread.id,
      sourceItemId: item.id,
      item,
    }),
  );
  return {
    thread: {
      id: shell.id,
      projectId: shell.projectId,
      title: shell.title,
      providerInstanceId: shell.providerInstanceId,
      modelSelection: shell.modelSelection,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      branch: shell.branch,
      worktreePath: shell.worktreePath,
      activeProviderThreadId: shell.activeProviderThreadId,
      lineage: shell.lineage,
      forkedFrom: null,
      ...(shell.linkOrigin === undefined ? {} : { linkOrigin: shell.linkOrigin }),
      ...(shell.delegatedFrom === undefined ? {} : { delegatedFrom: shell.delegatedFrom }),
      createdBy: shell.createdBy,
      creationSource: shell.creationSource,
      createdAt: AT,
      updatedAt: AT,
      archivedAt: null,
      settledOverride: shell.settledOverride,
      settledAt: shell.settledAt,
      lastVisitedAt: AT,
      deletedAt: thread.deleted ? AT : null,
    },
    runs: [...thread.runs],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions:
      thread.sessionError === undefined
        ? []
        : [
            {
              id: ProviderSessionId.make(`${thread.id}-session`),
              driver: ProviderDriverKind.make("codex"),
              providerInstanceId: shell.providerInstanceId,
              status: "error",
              cwd: "/workspace",
              model: null,
              capabilities:
                {} as OrchestrationV2ThreadProjection["providerSessions"][number]["capabilities"],
              extensionStatuses: [],
              createdAt: AT,
              updatedAt: AT,
              lastError: thread.sessionError,
            },
          ],
    providerThreads: [...(thread.providerThreads ?? [])],
    providerTurns: [],
    runtimeRequests: [...(thread.runtimeRequests ?? [])],
    messages: [],
    plans: [...(thread.plans ?? [])],
    turnItems: [...thread.items],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems,
    updatedAt: AT,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Keyed by thread id: a live thread subscription's queue, for pushing events to it.
const threadSubscribers = new Map<string, Queue.Queue<OrchestrationV2ThreadStreamItem>>();
let terminalMetadataSubscriber: Queue.Queue<TerminalMetadataStreamEvent> | null = null;
let shellSubscriber: Queue.Queue<OrchestrationV2ShellStreamItem> | null = null;
let threads: ReadonlyArray<FakeThread> = [];
let dispatched: OrchestrationV2Command[] = [];
let acceptCommands = false;
let projects: ReadonlyArray<OrchestrationProjectShell> = [project];
let holdCommand: (command: OrchestrationV2Command) => boolean = () => false;
let pendingDispatches: Array<{
  readonly command: OrchestrationV2Command;
  readonly reply: Deferred.Deferred<
    { readonly sequence: number },
    OrchestrationV2DispatchCommandError
  >;
}> = [];
let sequence = 1;
/** A second machine a test names itself, by its own name. */
interface FakeMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}
const configOf = (machine: FakeMachine | null): ServerConfig =>
  machine === null
    ? serverConfig()
    : {
        ...serverConfig(),
        environment: { ...serverConfig().environment, ...machine },
      };
const configSnapshot = (machine: FakeMachine | null = null) => ({
  version: 1 as const,
  type: "snapshot" as const,
  config: configOf(machine),
});
/** Threads that name no machine are on both, unless one of them does. */
const isOn = (thread: FakeThread, environmentId: EnvironmentId) =>
  threads.every((candidate) => candidate.machine === undefined) ||
  (thread.machine ?? ENVIRONMENT_ID) === environmentId;
const shellSnapshot = (environmentId = ENVIRONMENT_ID): OrchestrationV2ShellStreamItem => ({
  kind: "snapshot",
  snapshot: {
    schemaVersion: 1,
    snapshotSequence: sequence,
    projects,
    threads: threads
      .filter((thread) => !thread.olderSettled && !thread.deleted && isOn(thread, environmentId))
      .map(shellOf),
    archivedThreads: [],
  },
});
const publishSnapshots = () => {
  for (const subscriber of configSubscribers) {
    Effect.runSync(Queue.offer(subscriber, configSnapshot()));
  }
  if (shellSubscriber !== null) {
    sequence += 1;
    Effect.runSync(Queue.offerAll(shellSubscriber, [shellSnapshot(), { kind: "synchronized" }]));
  }
};
const configSubscribers = new Set<Queue.Queue<ReturnType<typeof configSnapshot>>>();
const subscribeConfig = (machine: FakeMachine | null = null) =>
  subscribe([configSnapshot(machine)], (queue) => {
    if (machine !== null) return () => {};
    configSubscribers.add(queue);
    return () => {
      configSubscribers.delete(queue);
    };
  });
let vcsStatusSubscriber: Queue.Queue<VcsStatusStreamEvent> | null = null;

const subscribe = <A>(first: ReadonlyArray<A>, register?: (queue: Queue.Queue<A>) => () => void) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const queue = yield* Queue.unbounded<A>();
      yield* Queue.offerAll(queue, first);
      if (register) {
        const unregister = register(queue);
        yield* Effect.addFinalizer(() => Effect.sync(unregister));
      }
      return Stream.fromQueue(queue);
    }),
  );

type RpcHandler = (input: never, environmentId: EnvironmentId) => unknown;
const handlers: Record<string, RpcHandler> = {
  // Recorded, and accepted only when the scenario asks, since a pending command holds every
  // later command on its thread. Accepted commands' events never arrive.
  [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command: OrchestrationV2Command) =>
    Effect.suspend(() => {
      dispatched.push(command);
      if (acceptCommands && !holdCommand(command)) {
        if (command.type !== "thread.fork" || shellSubscriber === null)
          return Effect.succeed({ sequence: sequence + 1 });
        const fork: FakeThread = {
          id: command.targetThreadId,
          title: command.title ?? (command.sideChat ? "Side chat" : "Fork"),
          ...(command.sideChat ? { sideChatOf: command.sourceThreadId } : {}),
          runs: [],
          items: [],
        };
        threads = [...threads, fork];
        sequence += 1;
        return Queue.offer(shellSubscriber, {
          kind: "thread.updated",
          sequence,
          location: "active",
          thread: shellOf(fork),
        }).pipe(Effect.as({ sequence }));
      }
      const reply = Deferred.makeUnsafe<
        { readonly sequence: number },
        OrchestrationV2DispatchCommandError
      >();
      pendingDispatches.push({ command, reply });
      return Deferred.await(reply);
    }),
  [WS_METHODS.subscribeTerminalMetadata]: (_input, environmentId) =>
    subscribe<TerminalMetadataStreamEvent>([{ type: "snapshot", terminals: [] }], (queue) => {
      if (environmentId !== ENVIRONMENT_ID) return () => {};
      terminalMetadataSubscriber = queue;
      return () => {
        if (terminalMetadataSubscriber === queue) terminalMetadataSubscriber = null;
      };
    }),
  [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: (_input, environmentId) =>
    subscribe<OrchestrationV2ShellStreamItem>(
      [shellSnapshot(environmentId), { kind: "synchronized" }],
      (queue) => {
        if (environmentId !== ENVIRONMENT_ID) return () => {};
        shellSubscriber = queue;
        return () => {
          if (shellSubscriber === queue) shellSubscriber = null;
        };
      },
    ),
  [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: (input: { readonly threadId: ThreadId }) => {
    const thread = threads.find((candidate) => candidate.id === input.threadId);
    if (!thread) return Stream.never;
    const detail = subscribe<OrchestrationV2ThreadStreamItem>(
      [
        { kind: "snapshot", snapshotSequence: sequence, projection: projectionOf(thread) },
        { kind: "synchronized" },
      ],
      (queue) => {
        threadSubscribers.set(thread.id, queue);

        // A replaced subscription closes after its successor registers.
        return () => {
          if (threadSubscribers.get(thread.id) === queue) threadSubscribers.delete(thread.id);
        };
      },
    );
    const held = thread.detailHeld;
    return held === undefined
      ? detail
      : Stream.unwrap(Effect.promise(() => held).pipe(Effect.as(detail)));
  },
  [ORCHESTRATION_V2_WS_METHODS.getTurnItem]: (input: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
  }) =>
    Effect.succeed({
      item:
        threads
          .find((candidate) => candidate.id === input.threadId)
          ?.items.find((item) => item.id === input.itemId) ?? null,
    }),
  // Record slices only, as the Inbox reads them; a whole projection stays unanswered as before.
  [ORCHESTRATION_V2_WS_METHODS.getThreadProjection]: (input: {
    readonly threadId: ThreadId;
    readonly fields?: ReadonlyArray<string>;
  }) => {
    const thread = threads.find((candidate) => candidate.id === input.threadId);
    if (thread === undefined || input.fields === undefined) return Effect.never;
    const projection = projectionOf(thread);
    const fields = new Set(input.fields);
    return Effect.succeed({
      ...projection,
      runtimeRequests: fields.has("runtimeRequests") ? projection.runtimeRequests : [],
      plans: fields.has("plans") ? projection.plans : [],
      turnItems: fields.has("turnItems") ? projection.turnItems : [],
      visibleTurnItems: [],
    });
  },
  [ORCHESTRATION_V2_WS_METHODS.getThreadFamily]: (input: { readonly threadId: ThreadId }) => {
    const rootOf = (thread: FakeThread) => parentOf(thread) ?? thread.id;
    const requested = threads.find((candidate) => candidate.id === input.threadId);
    return Effect.succeed({
      snapshotSequence: sequence,
      threads: requested
        ? threads.filter((thread) => rootOf(thread) === rootOf(requested)).map(shellOf)
        : [],
    });
  },
  [WS_METHODS.subscribeVcsStatus]: () =>
    subscribe<VcsStatusStreamEvent>([], (queue) => {
      vcsStatusSubscriber = queue;
      return () => {
        if (vcsStatusSubscriber === queue) vcsStatusSubscriber = null;
      };
    }),
  [WS_METHODS.subscribeServerConfig]: () => subscribeConfig(),
};

// Unanswered calls stay pending, like a server that has not replied yet.
const clientOf = (environmentId: EnvironmentId) =>
  new Proxy(handlers, {
    get: (target, method: string) => (input: never) => {
      const handler = target[method];
      if (handler) return handler(input, environmentId);
      const rpc = WsRpcGroup.requests.get(method);
      return rpc && RpcSchema.isStreamSchema(rpc.successSchema) ? Stream.never : Effect.never;
    },
  }) as unknown as WsRpcProtocolClient;

const session: Omit<EnvironmentConnectionLease["session"], "client"> = {
  initialConfig: Effect.sync(serverConfig),
  subscribeServerConfig: () => subscribeConfig(),
  ready: Effect.void,
  probe: Effect.void,
  inboundFrames: Effect.succeed(0),
  awaitingReply: Effect.succeed(false),
  closed: Effect.never,
};

const MACHINE_OFF = new ConnectionTransientError({ reason: "network", detail: "Switched off" });
/** The machines a test switched off, and what closes the sessions they had. */
const machinesOff = new Set<EnvironmentId>();
const closeSession = new Map<EnvironmentId, Deferred.Deferred<never, ConnectionAttemptError>>();

/** Takes a connected machine offline: its session closes, and none opens until it is back on. */
export function switchOffMachine(environmentId: EnvironmentId): void {
  machinesOff.add(environmentId);
  const closed = closeSession.get(environmentId);
  if (closed !== undefined) Effect.runSync(Deferred.fail(closed, MACHINE_OFF));
}
export const switchOnMachine = (environmentId: EnvironmentId) =>
  void machinesOff.delete(environmentId);

/**
 * Stands in for client-runtime's ConnectionDriver: every connection opens the session above, so
 * a second registered machine starts with the same project and threads. Live updates reach only
 * the first machine.
 */
export const fakeDriver = {
  connect: (
    entry: ConnectionCatalogEntry,
  ): Effect.Effect<EnvironmentConnectionLease, ConnectionAttemptError, Scope.Scope> =>
    // Like the real driver, a connection is not up until its session is ready.
    Effect.gen(function* () {
      if (machinesOff.has(entry.target.environmentId)) return yield* MACHINE_OFF;
      yield* session.ready;
      const closed = yield* Deferred.make<never, ConnectionAttemptError>();
      closeSession.set(entry.target.environmentId, closed);
      const { environmentId, label } = entry.target;
      const named = threads.some((thread) => thread.machine === environmentId);
      const machine = named ? { environmentId, label } : null;
      return {
        prepared: {
          environmentId: entry.target.environmentId,
          label: entry.target.label,
          httpBaseUrl: window.location.origin,
          socketUrl: window.location.origin.replace(/^http/, "ws"),
          httpAuthorization: null,
          target: entry.target,
        },
        session: {
          ...session,
          client: clientOf(entry.target.environmentId),
          initialConfig: Effect.sync(() => configOf(machine)),
          subscribeServerConfig: () => subscribeConfig(machine),
          closed: Deferred.await(closed),
        },
        refusedRouteIds: [],
      };
    }),
  preflight: () => Effect.succeed(true),
  checkHost: () => Effect.succeed<RouteCheck>("unchecked"),
};
export type FakeDriver = typeof fakeDriver;

const realFetch = globalThis.fetch;
// The app polls for its environment from import, before a test installs one. Hold that
// first discovery until then, so it neither asks the dev server nor waits for the next poll.
let releaseFirstDiscovery = () => {};
const firstInstall = new Promise<void>((resolve) => (releaseFirstDiscovery = resolve));
globalThis.fetch = (input, init) =>
  new URL(input instanceof Request ? input.url : String(input), window.location.href).pathname ===
  "/.well-known/t3/environment"
    ? firstInstall.then(() => globalThis.fetch(input, init))
    : realFetch(input, init);
const encodedDescriptor = Schema.encodeSync(ExecutionEnvironmentDescriptor)(
  Schema.decodeUnknownSync(ExecutionEnvironmentDescriptor)(descriptor),
);

/** Serves the environment's HTTP API and these threads until disposed. */
export function installFakeEnvironment(
  fixtures: ReadonlyArray<FakeThread>,
  options?: {
    readonly acceptCommands?: boolean;
    readonly keybindings?: ResolvedKeybindingsConfig;
    readonly extraProjects?: ReadonlyArray<
      Pick<OrchestrationProjectShell, "id" | "title"> &
        Partial<Pick<OrchestrationProjectShell, "repositoryIdentity" | "updatedAt">>
    >;
    /** The environment's whole project list, instead of the render project and `extraProjects`. */
    readonly projects?: ReadonlyArray<Pick<OrchestrationProjectShell, "id" | "title">>;
    /** Commands left unanswered even when accepting, until `rejectPendingCommand` or `acceptPendingCommand`. */
    readonly holdCommand?: (command: OrchestrationV2Command) => boolean;
    readonly providers?: ReadonlyArray<unknown>;
    readonly settings?: Record<string, unknown>;
    readonly scratchWorkspaceRoot?: string;
    /** Advertises Find in thread, as a server that serves it does. */
    readonly threadFind?: boolean;
    /** Advertises links to other machines, which a thread can move to. */
    readonly peerLinks?: boolean;
    /** Groups the project with its copy on another machine. */
    readonly repositoryIdentity?: OrchestrationProjectShell["repositoryIdentity"];
  },
): Disposable {
  threads = fixtures;
  const config = makeServerConfig(
    options?.providers ?? [CODEX_PROVIDER],
    fixtures.some((thread) => (thread.issues?.length ?? 0) > 0),
    options?.settings,
    options?.scratchWorkspaceRoot,
  );
  const { capabilities } = config.environment;
  baseServerConfig = {
    ...config,
    ...(options?.peerLinks === true
      ? {
          environment: {
            ...config.environment,
            capabilities: { ...capabilities, peerLinks: true },
          },
        }
      : {}),
    keybindings: options?.keybindings ?? DEFAULT_RESOLVED_KEYBINDINGS,
    ...(options?.threadFind === true ? { threadFind: true } : {}),
  };
  dispatched = [];
  acceptCommands = options?.acceptCommands === true;
  const listed = (extra: Pick<OrchestrationProjectShell, "id" | "title">) => ({
    ...project,
    ...extra,
    workspaceRoot: `/workspace/${extra.title}`,
  });
  projects = options?.projects?.map(listed) ?? [
    { ...project, repositoryIdentity: options?.repositoryIdentity ?? null },
    ...(options?.extraProjects ?? []).map(listed),
  ];
  publishSnapshots();
  holdCommand = options?.holdCommand ?? (() => false);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== window.location.origin) return realFetch(input, init);
    if (url.pathname === "/.well-known/t3/environment") return json(encodedDescriptor);
    if (url.pathname === "/api/auth/session") {
      return json({
        authenticated: true,
        auth,
        scopes: AuthStandardClientScopes,
        sessionMethod: "browser-session-cookie",
        expiresAt: "2099-01-01T00:00:00.000Z",
      });
    }
    // Snapshot endpoints fall back to the socket, which serves the same fixtures.
    if (/^\/(api|oauth|\.well-known)\//.test(url.pathname)) return json({}, 404);
    return realFetch(input, init);
  };
  releaseFirstDiscovery();
  return {
    [Symbol.dispose]: () => {
      globalThis.fetch = realFetch;
      threads = [];
      baseServerConfig = makeServerConfig([CODEX_PROVIDER]);
      dispatched = [];
      acceptCommands = false;
      projects = [project];
      holdCommand = () => false;
      pendingDispatches = [];
      publishSnapshots();
    },
  };
}

/** Answers the oldest unanswered command with the server's rejection. */
/** Delivers a live event to the open thread's subscription, as the server streams one. */
export function pushThreadEvent(event: OrchestrationV2DomainEvent): void {
  const subscriber = threadSubscribers.get(event.threadId);
  if (subscriber === undefined) throw new Error(`No subscription to thread ${event.threadId}`);
  sequence += 1;
  Effect.runSync(Queue.offer(subscriber, { kind: "event", sequence, event }));
}

export async function rejectPendingCommand(message: string): Promise<void> {
  const pending = pendingDispatches.shift();
  if (!pending) throw new Error("No pending command");
  await Effect.runPromise(
    Deferred.fail(
      pending.reply,
      new OrchestrationV2DispatchCommandError({
        commandId: pending.command.commandId,
        commandType: pending.command.type,
        message,
      }),
    ),
  );
}

/** Answers the oldest unanswered command as the server accepting it. */
export async function acceptPendingCommand(): Promise<void> {
  const pending = pendingDispatches.shift();
  if (!pending) throw new Error("No pending command");
  sequence += 1;
  await Effect.runPromise(Deferred.succeed(pending.reply, { sequence }));
}

/** Commands the app dispatched to the environment, oldest first. */
export function dispatchedCommands(): ReadonlyArray<OrchestrationV2Command> {
  return dispatched;
}

/**
 * Replaces the thread of the same id and sends its new shell, as the server does on a change;
 * with `detail`, its open detail subscription gets the new projection too.
 */
export function updateFakeThread(
  thread: FakeThread,
  options: { readonly detail?: boolean } = {},
): void {
  threads = threads.map((candidate) => (candidate.id === thread.id ? thread : candidate));
  const detail = options.detail === true ? threadSubscribers.get(thread.id) : undefined;
  if (detail !== undefined) {
    sequence += 1;
    Effect.runSync(
      Queue.offer(detail, {
        kind: "snapshot",
        snapshotSequence: sequence,
        projection: projectionOf(thread),
      }),
    );
  }
  if (shellSubscriber === null) return;
  sequence += 1;
  Effect.runSync(
    Queue.offer(shellSubscriber, {
      kind: "thread.updated",
      sequence,
      location: "active",
      thread: shellOf(thread),
    }),
  );
}

/** Answers one RPC method with `handler` until disposed. */
export function answerRpc(method: string, handler: RpcHandler): Disposable {
  const previous = handlers[method];
  handlers[method] = handler;
  return {
    [Symbol.dispose]: () => {
      if (previous) handlers[method] = previous;
      else delete handlers[method];
    },
  };
}
