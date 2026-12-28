import { RegistryContext } from "@effect/atom-react";
import { createMemoryHistory, type AnyRouter } from "@tanstack/react-router";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  MessageId,
  EnvironmentId,
  NodeId,
  PlanId,
  ProjectId,
  ProviderSessionId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  RunId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  THREAD_JUMP_KEYBINDING_COMMANDS,
  type ThreadJumpKeybindingCommand,
} from "@t3tools/contracts/keybindings";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2GetThreadProjectionError,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ThreadHandoffError } from "@t3tools/contracts/peerLink";
import type { ProjectReadFileInput, ProjectWriteFileInput } from "@t3tools/contracts/project";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  compileResolvedKeybindingRule,
} from "@t3tools/shared/keybindings";
import {
  collectAssistantCitations,
  serializeAssistantCitation,
} from "@t3tools/shared/assistantCitations";
import { chatMarkdownClipboardPayload } from "@t3tools/shared/markdownClipboard";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// Routes load lazily; their first transform would eat the test's timeout.
import "~/components/ChatView";
import { pendingDraftWork } from "~/components/chat/pendingDraftWork";
import {
  DraftId,
  queuedRunEditDraftId,
  readComposerDraftPrompt,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { openCommandPalette } from "~/commandPaletteBus";
import { useDiffPanelStore } from "~/diffPanelStore";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import {
  inboxAskPanelRef,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadShells } from "~/state/threads";
import { useThreadPopoutStore, type ThreadPopout } from "~/threadPopoutStore";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  acceptPendingCommand,
  answerRpc,
  dispatchedCommands,
  fakeBoardProject,
  fakeBoardRun,
  installFakeEnvironment,
  launchedLaneWithHistory,
  projectionOf,
  rejectPendingCommand,
  threadWithHistory,
  updateFakeThread,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { act, fakeTimers, render } from "../../test/render";
import {
  __isBoardReadingForTests,
  __resetBoardDataForTests,
  readLatestBoardSnapshot,
} from "./boardData";
import { appendBoardReplyDraft } from "./BoardItemAnswer";
import { buildBoardJobs } from "./boardJobs";
import {
  boardAnswerFingerprint,
  boardSentAsk,
  findBoardSentAnswer,
  readBoardSentAnswers,
  rememberBoardSentAnswer,
} from "./boardSentAnswers";
import {
  DEFAULT_FORK_SETTINGS,
  readForkSettings,
  updateForkSettings,
  type InboxLayout,
} from "./forkSettings";
import { DEFAULT_INBOX_SHORTCUTS, type InboxShortcuts } from "./inboxShortcuts.logic";
import { saveReply } from "./inboxReply";
import { inboxMoveAnswer, inboxSnoozeTimes } from "./inboxMoves.logic";
import { InboxWidgetSlot } from "./InboxProjects";
import { useInboxUiStore } from "./inboxUiStore";
import { readActiveSpaceViewKey, startSentNoticeTracking } from "./inboxView";
import { resetLauncherCache, useUnresolvedLaneKeys } from "./useLaunchedLanes";
import { inboxZeroVariant, systemTimeZone } from "./inboxZero.logic";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the Board suites' harness: a fake driver for the environment's socket
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const scheduledJobs = vi.hoisted(() => ({ tasks: [] as ScheduledTask[] }));

// The scheduled task subscription outlives a test's fake environment; these stand in for it.
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- as BoardJobs.browser.test.tsx stands in for the same subscription
vi.mock(import("./BoardScheduledJobsSection"), async (original) => ({
  ...(await original()),
  useBoardScheduledJobs: (_ids, projectNames, filterProjectKeys) => ({
    rows: buildBoardJobs(
      [{ environmentId: ENVIRONMENT_ID, tasks: scheduledJobs.tasks, timeZone: "UTC" }],
      projectNames,
      filterProjectKeys,
    ),
    total: scheduledJobs.tasks.length,
  }),
}));

/** While `holding`, the composer's voice input is busy and keeps each Send for `finish`. */
const dictation = vi.hoisted(() => ({
  holding: false,
  finish: null as ((text: string) => void) | null,
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- a recording needs a microphone and a speech model; this holds a Send as one would
vi.mock(import("~/speech/useEnvironmentSpeechInput"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentSpeechInput: (input) => {
      const speech = actual.useEnvironmentSpeechInput(input);
      return dictation.holding
        ? {
            ...speech,
            blocksSubmission: true,
            submitAfterDictation: (submit: (text: string) => void) => {
              dictation.finish = submit;
            },
          }
        : speech;
    },
  };
});

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

const DESK_THREAD = threadWithHistory("desk", 1);
const OTHER_THREAD = threadWithHistory("other", 1);
// Finished after its last visit, so its reply is unseen.
const REPLY_THREAD = { ...threadWithHistory("reply", 1), unseenReply: true as const };
const DESK_LINK = `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`;
const OTHER_PROJECT = ProjectId.make("project-other");

const BOARD = {
  built: "2026-12-01T10:00:00-06:00",
  desks: [
    {
      name: "Studio",
      slug: "studio",
      thread: DESK_LINK,
      domains: [
        { slug: "ops", label: "Ops", color: "#22a37a" },
        { slug: "money", label: "Money", color: "#e0567a" },
      ],
      items: [
        {
          id: "budget",
          type: "decide",
          ask: "How much budget should each request hold?",
          when: "now",
          summary: "Reserve enough for the largest expected request.",
          details:
            "Requests above the limit fail. See [the fix](https://github.com/acme/render/pull/12).",
          folds: [{ title: "History", text: "Raised twice last month." }],
          options: ["Use the maximum*", "Add a safety margin"],
          domain: "ops",
          checked: "2026-12-01T09:00:00-06:00",
        },
        {
          id: "copy",
          type: "send",
          ask: "Send the launch note?",
          when: "anytime",
          summary: "The draft is ready.",
          options: ["Send it*", "Hold"],
          domain: "money",
          labels: ["press"],
        },
        { id: "offsite", type: "do", ask: "Plan the offsite", when: "later" },
        {
          id: "renewal",
          type: "do",
          ask: "Renew the domain",
          when: "now",
          startsAt: "2099-01-01T00:00:00Z",
        },
        {
          id: "invoice",
          type: "do",
          ask: "Pay the invoice",
          when: "now",
          banner: "Waiting on finance",
        },
        {
          id: "deploy",
          type: "decide",
          ask: "Deploy the fix?",
          when: "now",
          status: "working",
          options: ["Ship", "Wait"],
          domain: "ops",
        },
      ],
      rows: [],
      today: [],
      errors: [],
    },
  ],
};

/**
 * The fake environment declares one Board folder and serves `board`, once `held` settles; null
 * declares none. A `second` folder beside it serves its own Board, or fails its read on null.
 * `files` are served by absolute path.
 */
let boardFolders = 0;
function declareBoard(
  board: () => unknown,
  held: Promise<void> = Promise.resolve(),
  second?: () => unknown,
  files: Readonly<Record<string, string>> = {},
) {
  const folder = `/inbox-board-${(boardFolders += 1)}`;
  const secondFolder = `${folder}-second`;
  const read = answerRpc(WS_METHODS.projectsReadFile, (input: ProjectReadFileInput) => {
    const folders = second === undefined ? [{ folder }] : [{ folder }, { folder: secondFolder }];
    const secondBoard = second?.() ?? null;
    const contents =
      input.relativePath === "~/.t3/board.json"
        ? JSON.stringify({ boards: board() === null ? [] : folders })
        : input.cwd === folder && input.relativePath === "data.json"
          ? JSON.stringify(board())
          : input.cwd === secondFolder && input.relativePath === "data.json" && secondBoard !== null
            ? JSON.stringify(secondBoard)
            : (files[
                input.relativePath.startsWith("/")
                  ? input.relativePath
                  : `${input.cwd}/${input.relativePath}`
              ] ?? null);
    const result = {
      relativePath: input.relativePath,
      contents: contents ?? "",
      byteLength: contents?.length ?? 0,
      truncated: false,
      exists: contents !== null,
    };
    return input.relativePath === "data.json"
      ? Effect.promise(() => held).pipe(Effect.as(result))
      : Effect.succeed(result);
  });
  const write = answerRpc(WS_METHODS.projectsWriteFile, (input: ProjectWriteFileInput) =>
    Effect.succeed({ relativePath: input.relativePath }),
  );
  return {
    [Symbol.dispose]: () => {
      write[Symbol.dispose]();
      read[Symbol.dispose]();
    },
  };
}

/** Accepts every attachment upload without sending its bytes, until disposed. */
function acceptAttachmentUploads(): Disposable {
  let uploads = 0;
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({
      attachmentId: `upload-${(uploads += 1)}`,
      relativeUrl: "/upload",
      expiresAt: 0,
    }),
  );
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]: () => {
      send.mockRestore();
      status.mockRestore();
      mint[Symbol.dispose]();
      verify[Symbol.dispose]();
    },
  };
}

const SPACES = [
  {
    id: "studio",
    name: "Studio",
    icon: "folder" as const,
    tint: "sky" as const,
    projectKeys: [`${ENVIRONMENT_ID}:/workspace/render`],
    gridThreadKeys: [],
    gridLabels: {},
  },
  {
    id: "elsewhere",
    name: "Elsewhere",
    icon: "folder" as const,
    tint: "emerald" as const,
    projectKeys: [`${ENVIRONMENT_ID}:/workspace/Other`],
    gridThreadKeys: [],
    gridLabels: {},
  },
];

async function mountInbox(
  options: {
    readonly view?: "inbox" | "threads";
    readonly holdCommand?: (command: OrchestrationV2Command) => boolean;
    readonly inboxShortcuts?: Partial<InboxShortcuts>;
    /** How the Inbox opens asks (its layout setting); Full unless given. */
    readonly layout?: InboxLayout;
    /** Keeps what an earlier mount stored on this device (the Inbox's picks, what was read). */
    readonly keepDevice?: boolean;
    /** More threads beside the desk's, the other project's and the unseen reply. */
    readonly threads?: ReadonlyArray<FakeThread>;
    /** The reply thread's last reply has been read, so Needs you lists no reply. */
    readonly replySeen?: boolean;
    /** The desk's thread is mid-turn. */
    readonly deskRunning?: boolean;
    /** The Board the environment serves; null declares none. */
    readonly board?: unknown;
    /** A second Board folder on the same machine, read on each refresh; null fails its read. */
    readonly secondBoard?: () => unknown;
    /** One Space, Studio, whose Inbox lists every project's jobs. */
    readonly oneSpace?: boolean;
    /** Spaces off, so no Inbox mode: Home and the Board as before. */
    readonly spacesOff?: boolean;
    /** Holds the Board's read until it settles. */
    readonly boardHeld?: Promise<void>;
    /** This device's answers sent from the Board, by ask key. */
    readonly sentAnswers?: Readonly<Record<string, unknown>>;
    readonly threadFind?: boolean;
    /** The machine links to others, which a thread can move to. */
    readonly peerLinks?: boolean;
    /** The server's settings, over the fixtures' defaults. */
    readonly settings?: Record<string, unknown>;
    readonly providers?: ReadonlyArray<unknown>;
    /** The other project is a GitHub checkout, so a pull request link resolves without a thread. */
    readonly otherOnGitHub?: boolean;
    /** The other project last changed before any thread moved, so render is the one used last. */
    readonly otherIdle?: boolean;
    /** The app's own keybindings, after T3's defaults. */
    readonly keybindings?: ReadonlyArray<{
      readonly key: string;
      readonly command:
        | "thread.next"
        | "rightPanel.close"
        | "rightPanel.toggleMaximized"
        | "chat.citeSelection"
        | ThreadJumpKeybindingCommand;
    }>;
    /** Files the machine serves, by absolute path. */
    readonly files?: Readonly<Record<string, string>>;
  } = {},
) {
  const stack = new AsyncDisposableStack();
  const desk: FakeThread = options.deskRunning
    ? {
        ...DESK_THREAD,
        working: "running",
        runs: [{ ...DESK_THREAD.runs[0]!, status: "running", completedAt: null }],
      }
    : DESK_THREAD;
  stack.use(
    installFakeEnvironment(
      [
        desk,
        OTHER_THREAD,
        options.replySeen ? threadWithHistory("reply", 1) : REPLY_THREAD,
        ...(options.threads ?? []),
      ],
      {
        acceptCommands: true,
        extraProjects: [
          {
            id: OTHER_PROJECT,
            title: "Other",
            ...(options.otherIdle ? { updatedAt: "2026-01-01T00:00:00.000Z" } : {}),
            ...(options.otherOnGitHub
              ? {
                  repositoryIdentity: {
                    canonicalKey: "github.com/acme/other",
                    locator: {
                      source: "git-remote",
                      remoteName: "origin",
                      remoteUrl: "https://github.com/acme/other.git",
                    },
                    provider: SourceControlProviderKind.make("github"),
                    owner: "acme",
                    name: "other",
                  },
                }
              : {}),
          },
        ],
        ...(options.holdCommand ? { holdCommand: options.holdCommand } : {}),
        ...(options.threadFind ? { threadFind: true } : {}),
        ...(options.peerLinks ? { peerLinks: true } : {}),
        ...(options.settings ? { settings: options.settings } : {}),
        ...(options.providers ? { providers: options.providers } : {}),
        ...(options.keybindings
          ? {
              keybindings: [
                ...DEFAULT_RESOLVED_KEYBINDINGS,
                ...options.keybindings.flatMap((rule) => compileResolvedKeybindingRule(rule) ?? []),
              ],
            }
          : {}),
      },
    ),
  );
  stack.use(
    declareBoard(
      () => (options.board === undefined ? BOARD : options.board),
      options.boardHeld,
      options.secondBoard,
      options.files,
    ),
  );
  stack.use(acceptAttachmentUploads());
  __resetBoardDataForTests();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  localStorage.removeItem("t3code:fork:board-sent-answers");
  localStorage.removeItem("t3code:fork:board-answer-routes");
  localStorage.removeItem("t3code:fork:inbox-moves");
  localStorage.removeItem("t3code:fork:inbox-runs-seen:v2");
  if (options.sentAnswers !== undefined) {
    localStorage.setItem("t3code:fork:board-sent-answers", JSON.stringify(options.sentAnswers));
  }
  if (!options.keepDevice) {
    localStorage.removeItem("t3code:fork:inbox-filter");
    localStorage.removeItem("t3code:fork:inbox-opened");
    // An earlier test's unsent or restored answers would show in this one's composers.
    useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  }
  localStorage.setItem(
    "t3code:fork:sidebar-view",
    JSON.stringify(options.view === "inbox" ? { studio: "inbox" } : {}),
  );
  localStorage.removeItem("t3code:fork:sidebar-view-routes");
  stack.defer(() => {
    localStorage.removeItem("t3code:fork:sidebar-view");
    localStorage.removeItem("t3code:fork:sidebar-view-routes");
    localStorage.removeItem("t3code:fork:board-sent-answers");
    localStorage.removeItem("t3code:fork:board-answer-routes");
    localStorage.removeItem("t3code:fork:inbox-moves");
    localStorage.removeItem("t3code:fork:inbox-runs-seen:v2");
  });
  useInboxUiStore.setState({
    expandedKey: null,
    spaceReturn: null,
    sentNotice: null,
    searches: {},
    splitMaximized: false,
    splitLast: null,
  });
  updateForkSettings({
    inboxLayout: options.layout ?? "full",
    boardEnabled: true,
    spacesEnabled: !options.spacesOff,
    spaces: options.oneSpace ? SPACES.slice(0, 1) : SPACES,
    defaultSpaceId: "studio",
    activeSpaceId: "studio",
    inboxShortcuts: { ...DEFAULT_INBOX_SHORTCUTS, ...options.inboxShortcuts },
  });
  stack.defer(() => {
    updateForkSettings({ ...DEFAULT_FORK_SETTINGS, spacesEnabled: false });
    useRightPanelStore.setState({ byThreadKey: {} });
  });
  await page.viewport(1400, 900);
  // On its Inbox, the Space's home is the Inbox's main list.
  const router = getRouter(
    createMemoryHistory({
      initialEntries: [options.view === "inbox" ? "/" : `/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`],
    }),
  );
  await router.load();
  // Leaving the page ends what waits on it, such as a sent message a chat has yet to show.
  stack.defer(() => router.history.push("/"));
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  // A Board read the environment leaves unanswered holds the app's shared query, so the next
  // mount's Board never loads: let the read land before the environment goes.
  stack.defer(() =>
    vi.waitFor(() => expect(__isBoardReadingForTests()).toBe(false), { timeout: 5000 }),
  );
  return { router, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

/** The main panel's list of the place the sidebar's Inbox opened. */
const mainList = () =>
  page.getByRole("region", { name: /^(Needs you|Running|Projects|Snoozed|Recently closed)$/ });
/** The shown tab's asks, without the Replies that Needs you lists under them. */
const mainAsks = () => mainList().getByLabelText("Asks", { exact: true });
/** Running's cards: asks a bot acts on after an answer. */
const acting = () => mainAsks();
/** Opens an ask from its tab's list in the main panel, from wherever an ask is open. */
async function openFromList(router: ReturnType<typeof getRouter>, name: RegExp) {
  const { inboxTab } = router.state.location.search;
  await act(() => router.navigate({ to: "/inbox", search: inboxTab ? { inboxTab } : {} }));
  await mainRow(name).click();
}
const sections = () => page.getByRole("navigation", { name: "Inbox sections" });
const rowKeys = (scope: ReturnType<typeof page.getByRole>) =>
  [...(scope.query()?.querySelectorAll<HTMLElement>("[data-inbox-row]") ?? [])].map(
    (row) => row.dataset.inboxKey,
  );
// The row's own button; the second is its ⋯ menu, named after the ask too.
const mainRow = (name: RegExp) =>
  mainList().getByRole("listitem").filter({ hasText: name }).getByRole("button").first();
/** One of the open Inbox's places in the sidebar, which the main panel lists. */
const tab = (name: RegExp) => sections().getByRole("button", { name });
/** The main panel's Filter button, named with how many picks are on. */
const filterButton = () => page.getByRole("button", { name: /^Filter(, \d+ on)?$/ });
/** Opens the Filter menu, clicks `name` in it, and closes it again. */
async function pickFilter(name: RegExp, role: "menuitemcheckbox" | "menuitemradio" | "menuitem") {
  await filterButton().click();
  await page.getByRole(role, { name }).click();
  if (role !== "menuitem") await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(page.getByRole("menu").query()).toBeNull());
}
const clearFilter = () => pickFilter(/^Clear filter$/, "menuitem");
/** A Space's dot at the bottom of the sidebar. */
const spaceDot = (name: RegExp) =>
  page.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name });
/** The Threads label over the Space's thread list: a heading, not a control. */
const threadsSection = () => page.getByRole("heading", { name: /^threads$/i });
/** The route shows Threads' place: no Inbox list or ask. */
const onThreads = (router: ReturnType<typeof getRouter>) =>
  router.state.location.pathname !== "/inbox" &&
  router.state.location.search.inboxItem === undefined;
/** A control's text ending in its count chip. */
const chipCount = (count: number) => new RegExp(`\\D${count}$`);
const messageDispatches = () =>
  dispatchedCommands().filter((command) => command.type === "message.dispatch");
const insertText = (text: string) => cdp().send("Input.insertText", { text });
/** Open Needs you: the Space's last Inbox place, and from the Inbox back to its last thread. */
const openInboxKey = "{ControlOrMeta>}{Alt>}{Shift>}i{/Shift}{/Alt}{/ControlOrMeta}";

/** Where the sidebar's rows sit: the Inbox's places, Threads and the desk thread's row. */
const sidebarShape = () =>
  [tab(/^Needs you/), tab(/^Running/), tab(/^Snoozed/), threadsSection()]
    .map((locator): Element => locator.element())
    .concat(document.querySelector(`[data-sidebar-row="${ENVIRONMENT_ID}:${DESK_THREAD.id}"]`)!)
    .map((element) => {
      const box = element.getBoundingClientRect();
      return [Math.round(box.left), Math.round(box.top), Math.round(box.height)];
    });

it("keeps one flat list under the Space, the Inbox's places then Threads' list, whatever the main panel shows", async () => {
  await using env = await mountInbox();
  const { router } = env;
  const deskKey = `${ENVIRONMENT_ID}:${DESK_THREAD.id}`;
  // On a thread: the Inbox with its Needs you count and its places, then the Space's threads.
  await expect.element(page.getByText(`Thread ${DESK_THREAD.id}`).first()).toBeVisible();
  expect(onThreads(router)).toBe(true);
  await expect.element(sections()).toBeVisible();
  // One flat list: no Inbox group above its places, no connector lines, all at one inset.
  expect(page.getByRole("button", { name: /^Inbox/ }).query()).toBeNull();
  expect(document.querySelector("[data-tree-branch]")).toBeNull();
  const rows = [tab(/^Needs you/), tab(/^Running/), tab(/^Snoozed/), threadsSection()];
  const lefts = rows.map((row) => Math.round(row.element().getBoundingClientRect().left));
  expect(new Set(lefts).size).toBe(1);
  for (const place of rows.slice(0, 3)) {
    const item = place.element().closest("li")!;
    expect(getComputedStyle(item, "::before").content).toBe("none");
  }
  // Needs you's count is amber while it holds any; Running has a still dot while it does.
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
  expect(
    tab(/^Needs you/)
      .element()
      .querySelector("[data-tone=warning]"),
  ).not.toBeNull();
  expect(
    tab(/^Snoozed/)
      .element()
      .querySelector("[data-tone]"),
  ).toBeNull();
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(1));
  const dot = tab(/^Running/)
    .element()
    .querySelector<HTMLElement>("[data-inbox-running-dot]")!;
  expect(dot).not.toBeNull();
  expect(getComputedStyle(dot).animationName).toBe("none");
  expect(dot.getAnimations()).toEqual([]);
  // Threads is a plain label: no control to click, hover or focus, and no icon.
  const label = threadsSection().element() as HTMLElement;
  expect(label.closest("button, a")).toBeNull();
  expect(label.hasAttribute("tabindex")).toBe(false);
  expect(label.querySelector("svg")).toBeNull();
  expect(getComputedStyle(label).textTransform).toBe("none");
  expect(getComputedStyle(label).cursor).not.toBe("pointer");
  // Needs you names Open Needs you's key in its tooltip; the old ⇧⌘\ switches nothing.
  expect(
    tab(/^Needs you/)
      .element()
      .getAttribute("aria-keyshortcuts"),
  ).toMatch(/^(Control\+)?Alt\+Shift\+(Meta\+)?I$/);
  await tab(/^Needs you/).hover();
  await expect.element(page.getByText(/^Needs you · (⌥⇧⌘I|Ctrl\+Alt\+Shift\+I)$/)).toBeVisible();
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}\\{/Shift}{/ControlOrMeta}");
  expect(onThreads(router)).toBe(true);
  await userEvent.unhover(tab(/^Needs you/));
  // Closed isn't a place here: the main panel's lists end in a link to it.
  expect(
    sections()
      .getByRole("button", { name: /Closed/ })
      .query(),
  ).toBeNull();
  expect(page.getByRole("tablist", { name: "Inbox tabs" }).query()).toBeNull();
  // No Pinned Grid in Inbox mode: a pinned thread lists with the rest.
  await act(() =>
    updateForkSettings({ spaces: [{ ...SPACES[0]!, gridThreadKeys: [deskKey] }, SPACES[1]!] }),
  );
  await expect.element(page.getByText(`Thread ${DESK_THREAD.id}`).first()).toBeVisible();
  expect(document.querySelector('[data-testid="space-grid"]')).toBeNull();
  expect(document.querySelector(`[data-sidebar-row="${deskKey}"]`)).not.toBeNull();
  const shape = sidebarShape();

  // A place opens its list in the main panel, titled after it; the sidebar keeps its shape.
  await tab(/^Needs you/).click();
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await expect.element(tab(/^Needs you/)).toHaveAttribute("aria-current", "page");
  await expect.element(page.getByRole("heading", { level: 1, name: "Needs you" })).toBeVisible();
  expect(sidebarShape()).toEqual(shape);
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "running" }));
  await expect.element(page.getByRole("heading", { level: 1, name: "Running" })).toBeVisible();
  await expect.element(tab(/^Running/)).toHaveAttribute("aria-current", "page");
  expect(
    tab(/^Needs you/)
      .element()
      .getAttribute("aria-current"),
  ).toBeNull();
  await vi.waitFor(() => expect(rowKeys(acting())).toEqual(["studio/deploy"]));
  // An open ask shows alone in the main panel; the sidebar still doesn't move.
  await mainRow(/Deploy the fix\?/).click();
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
  expect(sidebarShape()).toEqual(shape);
  expect(page.getByRole("list", { name: "Running", exact: true }).query()).toBeNull();

  // From Running's ask the key opens Needs you; from there it brings Threads back on its
  // thread, then the place the Inbox showed.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location).toMatchObject({ pathname: "/inbox", search: {} }),
  );
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`),
  );
  expect(onThreads(router)).toBe(true);
  expect(sidebarShape()).toEqual(shape);
  await act(() =>
    router.navigate({ to: "/inbox", search: { inboxTab: "running", inboxItem: "studio/deploy" } }),
  );
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: OTHER_THREAD.id },
    }),
  );
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/deploy" }),
  );
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.search).toEqual({}));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));

  // Another Space has nothing of Studio's in its Inbox.
  await act(() => updateForkSettings({ activeSpaceId: "elsewhere" }));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
  expect(document.querySelector("[data-inbox-running-dot]")).toBeNull();
  expect(
    tab(/^Needs you/)
      .element()
      .querySelector("[data-tone]"),
  ).toBeNull();

  // Each Space keeps the section it last showed, for "/" to land on.
  await act(() => updateForkSettings({ activeSpaceId: "studio" }));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await vi.waitFor(() =>
    expect(JSON.parse(localStorage.getItem("t3code:fork:sidebar-view") ?? "{}")).toEqual({
      studio: "threads",
      elsewhere: "inbox",
    }),
  );
  await act(() => router.navigate({ to: "/" }));
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/^\/draft\//));
  await act(() => updateForkSettings({ activeSpaceId: "elsewhere" }));
  await act(() => router.navigate({ to: "/" }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
});

it("switches Spaces from their dots, flags a Space whose asks wait, and keeps Ctrl+1–9", async () => {
  // On a Mac, where Ctrl+digit isn't a thread jump.
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  onTestFinished(() => platform.mockRestore());
  await using _env = await mountInbox({ view: "inbox" });
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  // Studio's desk has asks waiting; Elsewhere has none.
  await expect.element(spaceDot(/^Studio, asks waiting$/)).toHaveAttribute("aria-current", "true");
  await expect.element(spaceDot(/^Elsewhere$/)).not.toHaveAttribute("aria-current");
  expect(page.getByTestId("space-dot-elsewhere").element().dataset.dot).toBeUndefined();
  expect(page.getByTestId("space-dot-studio").element().dataset.dot).toBe("needs");
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await expect.element(spaceDot(/^Elsewhere$/)).toHaveAttribute("aria-current", "true");
  await expect.element(page.getByTestId("space-dots-name")).toHaveTextContent("Elsewhere");
  // Ctrl+1–9 still pick the Nth Space.
  await userEvent.keyboard("{Control>}1{/Control}");
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("studio"));
  await expect.element(spaceDot(/^Studio/)).toHaveAttribute("aria-current", "true");
});

it("flags a Space's dot by what its Inbox lists under Needs you, this Mac's moves included", async () => {
  const desk = BOARD.desks[0]!;
  await using _env = await mountInbox({
    view: "inbox",
    board: {
      ...BOARD,
      desks: [
        { ...desk, items: desk.items.filter((item) => ["budget", "offsite"].includes(item.id)) },
      ],
    },
  });
  const flagged = () => page.getByTestId("space-dot-studio").element().dataset.dot;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget"]));
  expect(flagged()).toBe("needs");
  // Its only ask in Needs you, parked: nothing waits there.
  await moveFromRowMenu("How much budget should each request hold?", "Snooze", "No wake time");
  await vi.waitFor(() => expect(sentBoardAnswers()).toHaveLength(1));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual([]));
  await vi.waitFor(() => expect(flagged()).toBeUndefined());
  // A later ask woken here waits again.
  await tab(/^Snoozed/).click();
  await moveFromRowMenu("Plan the offsite", "Wake now");
  await vi.waitFor(() => expect(sentBoardAnswers()).toHaveLength(2));
  await vi.waitFor(() => expect(flagged()).toBe("needs"));
});

/** Closes the Board tabs a test opens, which would otherwise sit beside later tests' threads. */
const closeBoardTabsAfter = () =>
  onTestFinished(() => {
    useRightPanelStore.setState({ byThreadKey: {} });
  });

const homeRow = () => page.getByRole("button", { name: "Home", exact: true });
// The sidebar's row; the panel's own tab is named "Board" alone.
const boardRow = () => page.getByRole("button", { name: /^Board(, \d+ need you)?$/ });
const boardTab = () => page.getByTestId("board-right-panel-tab");
const homeKey = "{ControlOrMeta>}{Alt>}{Shift>}h{/Shift}{/Alt}{/ControlOrMeta}";
const boardKey = "{ControlOrMeta>}{Alt>}{Shift>}b{/Shift}{/Alt}{/ControlOrMeta}";

/** Whether the command palette, opened on `query`, offers Open Home; it closes again after. */
async function paletteOffersHome(): Promise<boolean> {
  await act(() => openCommandPalette({ query: "Open" }));
  await expect.element(page.getByRole("option", { name: /^Open settings/ })).toBeVisible();
  const offered = page.getByRole("option", { name: /^Open Home/ }).query() !== null;
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(page.getByRole("option").query()).toBeNull());
  return offered;
}

it("has no Home or Board in Inbox mode, in either section", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox();
  const { router } = env;
  const otherPath = `/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`;
  const otherRef = { environmentId: ENVIRONMENT_ID, threadId: OTHER_THREAD.id };
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherPath));
  await expect.element(page.getByRole("textbox", { name: /^Message/ })).toBeVisible();
  // Threads: no rows, no Board tab beside the thread, no keys, no palette entry.
  expect(homeRow().query()).toBeNull();
  expect(boardRow().query()).toBeNull();
  await act(() => useRightPanelStore.getState().openBoard(otherRef));
  expect(boardTab().query()).toBeNull();
  await userEvent.keyboard(homeKey);
  await userEvent.keyboard(boardKey);
  expect(router.state.location.pathname).toBe(otherPath);
  expect(boardTab().query()).toBeNull();
  expect(await paletteOffersHome()).toBe(false);

  // The Inbox: the same.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await expect.element(sections()).toBeVisible();
  expect(homeRow().query()).toBeNull();
  expect(boardRow().query()).toBeNull();
  await userEvent.keyboard(homeKey);
  expect(router.state.location.pathname).toBe("/inbox");
});

it("keys through only the right panel's shown tabs beside the Inbox, and opens its launcher over a hidden Board", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const otherRef = scopeThreadRef(ENVIRONMENT_ID, OTHER_THREAD.id);
  const panel = () =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, otherRef);
  const launcher = () => document.querySelector("[data-surface-launcher-keys]");
  // The thread's only tab is the Board, left open from Threads.
  await act(() => useRightPanelStore.getState().openBoard(otherRef));
  await act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${OTHER_THREAD.id}` }));
  await expect.element(page.getByRole("textbox", { name: /^Message/ })).toBeVisible();
  expect(launcher()).toBeNull();
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}b{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => expect(launcher()).not.toBeNull());
  // Threads keeps it.
  expect(panel().surfaces.map((surface) => surface.kind)).toEqual(["board"]);

  // Files and Diff beside the hidden Board: the second shown tab is Diff.
  const board = panel().surfaces[0]!;
  await act(() =>
    useRightPanelStore.setState((state) => ({
      byThreadKey: {
        ...state.byThreadKey,
        [scopedThreadKey(otherRef)]: {
          ...panel(),
          isOpen: true,
          activeSurfaceId: board.id,
          surfaces: [board, { id: "files", kind: "files" }, { id: "diff", kind: "diff" }],
        },
      },
    })),
  );
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}2{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => expect(panel().activeSurfaceId).toBe("diff"));
});

it("takes Board links, Home and the Board page to the Inbox from either section", async () => {
  const history = threadWithHistory("linker", 1);
  const linker: FakeThread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, text: "Check [the budget](t3-board://studio/budget) first." }
        : item,
    ),
  };
  closeBoardTabsAfter();
  await using env = await mountInbox({ view: "inbox", threads: [linker] });
  const { router } = env;
  const linkerPath = `/${ENVIRONMENT_ID}/${linker.id}`;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  // From Threads, a link opens the ask over the thread its answers go to, and the Inbox with it.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await act(() => router.navigate({ to: linkerPath }));
  await page.getByRole("link", { name: "the budget" }).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" });
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
  await expect.element(sections()).toBeVisible();
  expect(page.getByTestId("board-right-panel-tab").query()).toBeNull();
  // Threads comes back on the chat the link was clicked in.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(linkerPath));

  // Home lands on Needs you, opening the Inbox from Threads, which still comes back on its chat.
  await act(() => router.navigate({ to: "/board", search: { boardView: "home" } }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.search).toEqual({});
  await expect.element(sections()).toBeVisible();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(linkerPath));
  await userEvent.keyboard(openInboxKey);
  await expect.element(sections()).toBeVisible();
  // The Board page itself lands on the matching tab: its Jobs on Running.
  await act(() => router.navigate({ to: "/board", search: { boardView: "jobs" } }));
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "running" }));
  expect(router.state.location.pathname).toBe("/inbox");
});

/** A thread whose last answer links `link` (Markdown). */
function threadLinking(id: string, link: string): FakeThread {
  const history = threadWithHistory(id, 1);
  return {
    ...history,
    items: history.items.map((item) =>
      item.type === "assistant_message" ? { ...item, text: `Check ${link} first.` } : item,
    ),
  };
}

it("opens a Board link clicked while the Board loads once its machine's Board is read", async () => {
  let release = () => {};
  const boardHeld = new Promise<void>((resolve) => (release = resolve));
  const linker = threadLinking("linker", "[the launch note](t3-board://studio/copy)");
  await using env = await mountInbox({ view: "inbox", threads: [linker], boardHeld });
  const { router } = env;
  await act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${linker.id}` }));
  await page.getByRole("link", { name: "the launch note" }).click();
  await expect.element(page.getByText("Loading the board…")).toBeVisible();
  release();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  expect(router.state.location.search).toEqual({ inboxItem: "studio/copy" });
  // Opened, it counts as read.
  await act(() => router.navigate({ to: "/inbox" }));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  const unread = () =>
    rowKeys(mainAsks()).filter(
      (key) => document.querySelector(`[data-inbox-key="${key}"] [data-inbox-unread]`) !== null,
    );
  expect(unread()).toEqual(["studio/budget"]);
});

it("opens an ask over another Space's chat in the Space that lists it, read once its card shows", async () => {
  const elsewhereChat: FakeThread = {
    ...threadWithHistory("elsewhere-chat", 1),
    projectId: OTHER_PROJECT,
  };
  const desk = BOARD.desks[0]!;
  await using env = await mountInbox({
    view: "inbox",
    threads: [elsewhereChat],
    board: {
      ...BOARD,
      desks: [
        {
          ...desk,
          items: desk.items.map((item) =>
            item.id === "copy"
              ? { ...item, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${elsewhereChat.id}` }
              : item,
          ),
        },
      ],
    },
  });
  const { router } = env;
  const copyUnread = () =>
    document.querySelector('[data-inbox-key="studio/copy"] [data-inbox-unread]') !== null;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  expect(copyUnread()).toBe(true);
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${elsewhereChat.id}`),
  );
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" });
  await expect.element(page.getByRole("article", { name: "Ask" }), { timeout: 5000 }).toBeVisible();
  await expect.element(spaceDot(/^Studio/)).toHaveAttribute("aria-current", "true");
  expect(readForkSettings().activeSpaceId).toBe("studio");
  await act(() => router.navigate({ to: "/inbox" }));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  expect(copyUnread()).toBe(false);
});

const focusedKey = () => (document.activeElement as HTMLElement | null)?.dataset.inboxKey;

it("leaves ⌘1–9 to the thread while no Inbox list or ask shows", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/Thread reply/).click();
  const replyPath = `/${ENVIRONMENT_ID}/${REPLY_THREAD.id}`;
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(replyPath));
  // Registered after the Inbox's own capture listener, so it sees what that one did.
  let prevented: boolean | null = null;
  const listen = (event: KeyboardEvent) => {
    if (event.code === "Digit1") prevented = event.defaultPrevented;
  };
  window.addEventListener("keydown", listen, { capture: true });
  try {
    await userEvent.click(itemEditor());
    await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
    await vi.waitFor(() => expect(prevented).toBe(false));
    expect(router.state.location.search).not.toHaveProperty("inboxItem");

    // With the sidebar collapsed too.
    await act(() => router.navigate({ to: replyPath }));
    await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-slot="sidebar"][data-state="collapsed"]'),
      ).not.toBeNull(),
    );
    prevented = null;
    await userEvent.click(itemEditor());
    await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
    await vi.waitFor(() => expect(prevented).toBe(false));
    expect(router.state.location.search).not.toHaveProperty("inboxItem");
  } finally {
    window.removeEventListener("keydown", listen, { capture: true });
  }
  // The sidebar's state outlives the mount; later tests need it open.
  await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="sidebar"][data-state="expanded"]')).not.toBeNull(),
  );
});

it("leaves the Inbox's Previous key to the thread while no Inbox list or ask shows", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/Thread reply/).click();
  const replyPath = `/${ENVIRONMENT_ID}/${REPLY_THREAD.id}`;
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(replyPath));
  await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="sidebar"][data-state="collapsed"]')).not.toBeNull(),
  );
  try {
    // A plain thread is Threads' place: the key steps the thread list, never into an ask.
    await userEvent.click(itemEditor());
    await userEvent.keyboard("{ControlOrMeta>}{Shift>}[[{/Shift}{/ControlOrMeta}");
    await vi.waitFor(() => expect(onThreads(router)).toBe(true));
    expect(router.state.location.search).not.toHaveProperty("inboxItem");
  } finally {
    // The sidebar's state outlives the mount; later tests need it open.
    await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
    await vi.waitFor(() =>
      expect(document.querySelector('[data-slot="sidebar"][data-state="expanded"]')).not.toBeNull(),
    );
  }
});

it("puts focus on the Inbox list as it opens: its last focused row, else its first", async () => {
  await using env = await mountInbox();
  const { router } = env;
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`),
  );
  await tab(/^Needs you/).click();
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/budget"));
  await userEvent.keyboard("{ArrowDown}");
  expect(focusedKey()).toBe("studio/copy");

  // A section link focuses its tab's list on the row last selected in that tab, else its first.
  await sections()
    .getByRole("button", { name: /^Snoozed/ })
    .click();
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/renewal"));
  await sections()
    .getByRole("button", { name: /^Needs you/ })
    .click();
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/copy"));
  await userEvent.keyboard("{ArrowUp}");

  // Back from Threads, the row last focused takes focus again.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/budget"));
});

it("brings each view back where it was left: Threads' thread, the Inbox's tab or open ask", async () => {
  await using env = await mountInbox();
  const { router } = env;
  const otherPath = `/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`;
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherPath));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await sections()
    .getByRole("button", { name: /^Snoozed/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxTab: "snoozed" }),
  );

  // The key brings each view back.
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: OTHER_THREAD.id },
    }),
  );
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxTab: "snoozed" }),
  );
  expect(router.state.location.pathname).toBe("/inbox");

  // An open ask comes back while its tab still lists it.
  await sections()
    .getByRole("button", { name: /^Needs you/ })
    .click();
  await mainRow(/Send the launch note/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherPath));
  expect(router.state.location.search).not.toHaveProperty("inboxItem");
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
});

it("brings Threads back to a thread only while its Space lists it, staying in the Space", async () => {
  // Studio's project is the one used last, which the app's own new thread would pick.
  await using env = await mountInbox({ otherIdle: true });
  const { router } = env;
  const otherPath = `/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`;
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherPath));
  // Elsewhere, never visited, keeps Studio's chat on screen; its Inbox opens from there.
  localStorage.removeItem("t3code:fork:space-last-threads");
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  expect(router.state.location.pathname).toBe(otherPath);
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));

  // Studio's chat isn't Elsewhere's to come back to: a new thread starts in Elsewhere's own
  // project instead, though Studio's is the one used last.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/^\/draft\//));
  const draftId = DraftId.make(router.state.location.pathname.slice("/draft/".length));
  expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
    environmentId: ENVIRONMENT_ID,
    projectId: OTHER_PROJECT,
  });
  await expect.element(spaceDot(/^Elsewhere/)).toHaveAttribute("aria-current", "true");
  expect(readForkSettings().activeSpaceId).toBe("elsewhere");
});

/** The main list's row of one of boardWithAsks' asks, by its key. */
const askRow = (key: string | undefined) =>
  mainRow(new RegExp(`Ask number ${key?.replace("studio/a", "")}\\?`));

/** Studio's desk with `count` asks waiting now, each `lines` lines long. */
function boardWithAsks(count: number, lines = 1) {
  const desk = BOARD.desks[0]!;
  const details = Array.from({ length: lines }, (_, line) => `Line ${line + 1} of the details.`);
  return {
    ...BOARD,
    desks: [
      {
        ...desk,
        items: Array.from({ length: count }, (_, index) => ({
          id: `a${index + 1}`,
          type: "decide",
          ask: `Ask number ${index + 1}?`,
          when: "now",
          details: details.join("\n\n"),
          options: ["Yes", "No"],
        })),
      },
    ],
  };
}

it("opens Needs you with the key from Running, Snoozed and Recently closed, as its selection and scroll were left, and the last thread from Needs you", async () => {
  const [studio, ...others] = BOARD_WITH_DONE.desks;
  const board = {
    ...BOARD_WITH_DONE,
    desks: [
      { ...studio!, items: [...boardWithAsks(30).desks[0]!.items, ...studio!.items] },
      ...others,
    ],
  };
  await using env = await mountInbox({ view: "inbox", board, replySeen: true });
  const { router } = env;
  await vi.waitFor(() => expect(rowKeys(mainAsks()).length).toBeGreaterThan(30));
  const list = () => mainList().element();
  await vi.waitFor(() => expect(focusedKey()).toBe(rowKeys(mainList())[0]));
  await userEvent.keyboard(listBottomKey);
  const selected = rowKeys(mainList()).at(-1);
  await vi.waitFor(() => expect(focusedKey()).toBe(selected));
  const top = list().scrollTop;
  expect(top).toBeGreaterThan(0);
  const backOnNeedsYou = async () => {
    await vi.waitFor(() =>
      expect(router.state.location).toMatchObject({ pathname: "/inbox", search: {} }),
    );
    await vi.waitFor(() => expect(focusedKey()).toBe(selected));
    expect(list().scrollTop).toBe(top);
  };

  // From another tab's list, or an ask opened from one, the key opens Needs you as it was.
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(acting())).toEqual(["studio/deploy"]));
  await userEvent.keyboard(openInboxKey);
  await backOnNeedsYou();
  await tab(/^Running/).click();
  await mainRow(/Deploy the fix\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      inboxTab: "running",
      inboxItem: "studio/deploy",
    }),
  );
  await userEvent.keyboard(openInboxKey);
  await backOnNeedsYou();
  await tab(/^Snoozed/).click();
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/renewal"));
  await userEvent.keyboard(openInboxKey);
  await backOnNeedsYou();
  await openClosedAsk(router, /Move hosting/);
  await expect.element(closedCard().getByRole("heading", { name: "Move hosting?" })).toBeVisible();
  await userEvent.keyboard(openInboxKey);
  await backOnNeedsYou();

  // On Needs you, its list or an ask opened from it, the key goes back to the last thread, and
  // from there to the Inbox's place.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location).toMatchObject({ pathname: "/inbox", search: {} }),
  );
  await vi.waitFor(() => expect(focusedKey()).toBe(selected));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxItem: selected }));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxItem: selected }));
});

it("keeps each Space's list on a switch away and back: its selected row and its scroll", async () => {
  await using env = await mountInbox({ view: "inbox", board: boardWithAsks(30) });
  const { router } = env;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(30));
  const selected = rowKeys(mainAsks())[14];
  await vi.waitFor(() => expect(focusedKey()).toBe(rowKeys(mainAsks())[0]));
  for (let step = 0; step < 14; step += 1) await userEvent.keyboard("{ArrowDown}");
  expect(focusedKey()).toBe(selected);
  const list = () => mainList().element();
  list().scrollTop = 300;
  list().dispatchEvent(new Event("scroll"));
  const height = list().scrollHeight;

  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("studio"));
  await vi.waitFor(() => expect(focusedKey()).toBe(selected));
  expect(router.state.location.pathname).toBe("/inbox");
  // Once its rows have laid out as before, not only as it opens.
  await vi.waitFor(() => expect(list().scrollHeight).toBe(height));
  expect(list().scrollTop).toBe(300);
  expect(document.activeElement?.matches(":focus-visible")).toBe(true);
});

it("brings a Space back on its open ask after a switch, N of M and its scroll as left", async () => {
  await using env = await mountInbox({ view: "inbox", board: boardWithAsks(3, 80) });
  const { router } = env;
  const position = () => document.querySelector("[data-inbox-ask-position]")?.textContent;
  const pane = () => document.querySelector<HTMLElement>("[data-fork-inbox-pane]");
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(3));
  const second = rowKeys(mainAsks())[1];
  await askRow(second).click();
  await vi.waitFor(() => expect(position()).toBe("2 of 4"));
  pane()!.scrollTop = 400;
  pane()!.dispatchEvent(new Event("scroll"));

  // Elsewhere, never shown, keeps the chat; its Inbox's list is its place then.
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: second }));
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
  await vi.waitFor(() => expect(position()).toBe("2 of 4"));
  expect(pane()!.scrollTop).toBe(400);

  // Elsewhere comes back on its list, as left.
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
});

it("brings a Space back on an ask reopened at its top there, not where it was scrolled before", async () => {
  await using env = await mountInbox({ view: "inbox", board: boardWithAsks(3, 80) });
  const { router } = env;
  const pane = () => document.querySelector<HTMLElement>("[data-fork-inbox-pane]");
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(3));
  const first = rowKeys(mainAsks())[0]!;
  await askRow(first).click();
  await vi.waitFor(() => expect(pane()).not.toBeNull());
  pane()!.scrollTop = 400;
  pane()!.dispatchEvent(new Event("scroll"));
  await act(() => router.navigate({ to: "/inbox" }));
  await vi.waitFor(() => expect(pane()).toBeNull());
  await askRow(first).click();
  await vi.waitFor(() => expect(pane()).not.toBeNull());
  expect(pane()!.scrollTop).toBe(0);

  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: first }));
  await vi.waitFor(() => expect(pane()).not.toBeNull());
  expect(pane()!.scrollTop).toBe(0);
});

it("brings a Space back on its list, near where its open ask sat, once that ask has closed", async () => {
  const board = boardWithAsks(3);
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(3));
  const [first, second, third] = rowKeys(mainAsks());
  await askRow(second).click();
  await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: second }));
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));

  // The desk closes the ask meanwhile: Studio's list comes back on the row now in its place.
  board.desks[0]!.items = board.desks[0]!.items.filter((item) => `studio/${item.id}` !== second);
  await refreshBoard();
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual([first, third]));
  expect(router.state.location.search).not.toHaveProperty("inboxItem");
  await vi.waitFor(() => expect(focusedKey()).toBe(third));
});

it("brings a Space back on its open ask once its Board's failed read goes through", async () => {
  let failing = false;
  const other = { name: "Other", slug: "other", items: [], rows: [], today: [], errors: [] };
  await using env = await mountInbox({
    view: "inbox",
    board: { built: BOARD.built, desks: [other] },
    secondBoard: () => (failing ? null : BOARD),
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));

  // As after a reload: Studio's Board fails its read with nothing read before.
  failing = true;
  __resetBoardDataForTests();
  await refreshBoard();
  await vi.waitFor(() => expect(readLatestBoardSnapshot().failed).toEqual([ENVIRONMENT_ID]));
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("studio"));
  // Its list shows meanwhile, under the ask's route.
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  expect(router.state.location.pathname).toBe("/inbox");

  failing = false;
  await refreshBoard();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" });
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
});

it("keeps the remembered ask on Open Needs you while its Board's read fails, and opens it once it goes through", async () => {
  let failing = false;
  const other = { name: "Other", slug: "other", items: [], rows: [], today: [], errors: [] };
  await using env = await mountInbox({
    view: "inbox",
    // No reply waits either, so only the failed Board stands between this and inbox zero.
    replySeen: true,
    board: { built: BOARD.built, desks: [other] },
    secondBoard: () => (failing ? null : BOARD),
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  // Out to the ask's thread as a plain chat, in the same Space.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));

  // As after a reload: the ask's Board fails its read with nothing read before.
  failing = true;
  __resetBoardDataForTests();
  await refreshBoard();
  await vi.waitFor(() => expect(readLatestBoardSnapshot().failed).toEqual([ENVIRONMENT_ID]));
  await userEvent.keyboard(openInboxKey);
  // The list shows meanwhile, under the ask's route, which stays the Space's place.
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
  expect(JSON.parse(localStorage.getItem("t3code:fork:sidebar-view-routes")!).studio.inbox).toEqual(
    { tab: "needs", item: "studio/budget" },
  );
  // The list says the read failed rather than inbox zero (r1 #12).
  await expect.element(page.getByText("Some asks couldn't be read", { exact: true })).toBeVisible();
  expect(page.getByRole("heading", { name: "Inbox zero" }).query()).toBeNull();

  failing = false;
  await refreshBoard();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" });
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
});

it("opens every new ask at its top: after an answer, and stepping with ↑ and ↓", async () => {
  await using env = await mountInbox({ view: "inbox", board: boardWithAsks(3, 80) });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  const pane = () => document.querySelector<HTMLElement>("[data-fork-inbox-pane]")!;
  const scrollDown = () => {
    pane().scrollTop = pane().scrollHeight;
    expect(pane().scrollTop).toBeGreaterThan(0);
  };
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(3));
  const [first, second] = rowKeys(mainAsks());
  await askRow(first).click();
  await vi.waitFor(() => expect(document.querySelector("[data-fork-inbox-pane]")).not.toBeNull());
  scrollDown();
  await page.getByRole("button", { name: "Next ask", exact: true }).click();
  await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: second }));
  await vi.waitFor(() => expect(pane().scrollTop).toBe(0));
  scrollDown();
  await page.getByRole("button", { name: "Previous ask", exact: true }).click();
  await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: first }));
  await vi.waitFor(() => expect(pane().scrollTop).toBe(0));

  // Answered from the bottom of its card, the ask opens the next at its top.
  scrollDown();
  await card.getByRole("button", { name: /^Yes/ }).click();
  await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: second }));
  await vi.waitFor(() => expect(pane().scrollTop).toBe(0));
});

it("takes a reply the Inbox opened for Threads' place, and switches between it and the list", async () => {
  await using env = await mountInbox();
  const { router } = env;
  const otherPath = `/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`;
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherPath));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await sections()
    .getByRole("button", { name: /^Snoozed/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxTab: "snoozed" }),
  );
  // From Snoozed the key opens Needs you, and from there the thread.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location).toMatchObject({ pathname: "/inbox", search: {} }),
  );
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherPath));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location).toMatchObject({ pathname: "/inbox", search: {} }),
  );
  await mainRow(/Thread reply/).click();
  const replyPath = `/${ENVIRONMENT_ID}/${REPLY_THREAD.id}`;
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(replyPath));

  // The reply is a plain thread, so the key goes back to the list it was opened from.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.search).not.toHaveProperty("inboxTab");
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(replyPath));
});

it("brings back an Inbox left on Parked, before Parked merged into Snoozed, on Snoozed", async () => {
  await using env = await mountInbox();
  const { router } = env;
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`),
  );
  localStorage.setItem(
    "t3code:fork:sidebar-view-routes",
    JSON.stringify({ studio: { inbox: { tab: "parked", item: null } } }),
  );
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.search).toEqual({ inboxTab: "snoozed" });
  await expect.element(tab(/^Snoozed/)).toHaveAttribute("aria-current", "page");
});

it("selects the row an older build kept as its one list selection (r1 #12)", async () => {
  await using env = await mountInbox();
  const { router } = env;
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`),
  );
  localStorage.setItem(
    "t3code:fork:sidebar-view-routes",
    JSON.stringify({
      studio: {
        inbox: { tab: "needs", item: null },
        focus: { tab: "needs", key: "studio/copy", index: 1 },
      },
    }),
  );
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/copy"));
});

it("shows Snoozed on Back to a history entry an older build left on Parked", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  // Written straight to history, as an older build's entry comes back: no route validation.
  await act(() => router.history.push("/inbox?inboxTab=parked"));
  await act(() => router.history.push("/inbox"));
  await expect.element(tab(/^Needs you/)).toHaveAttribute("aria-current", "page");
  await act(() => router.history.back());
  await expect.element(tab(/^Snoozed/)).toHaveAttribute("aria-current", "page");
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toContain("studio/offsite"));
});

it("takes In progress's old name, in a link, history or a stored place, for Running", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "inflight" } as never }));
  await expect.element(tab(/^Running/)).toHaveAttribute("aria-current", "page");
  expect(router.state.location.search).toEqual({ inboxTab: "running" });
  await act(() => router.history.push("/inbox?inboxTab=inflight"));
  await expect.element(tab(/^Running/)).toHaveAttribute("aria-current", "page");
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/deploy"]));
  // A place stored by an earlier build comes back on Running too.
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: OTHER_THREAD.id },
    }),
  );
  localStorage.setItem(
    "t3code:fork:sidebar-view-routes",
    JSON.stringify({ studio: { inbox: { tab: "inflight", item: null } } }),
  );
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "running" }));
  await expect.element(page.getByRole("heading", { level: 1, name: "Running" })).toBeVisible();
});

it("opens the list's Nth ask with a bound Open Ask 1–9, by its tab and filter, and leaves Threads its jumps", async () => {
  await using env = await mountInbox({ view: "inbox", inboxShortcuts: { jumpToAsk: "mod+1" } });
  const { router } = env;
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/budget"));
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );

  // Filtered to Money, the first ask is the launch note.
  await act(() => router.navigate({ to: "/inbox" }));
  await pickFilter(/^Money/, "menuitemcheckbox");
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/copy"]));
  // Past the last ask, ⌘2 opens nothing, not the reply listed under the asks.
  await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await act(() => router.history.back());
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(messageDispatches()).toEqual([]);
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );

  // In Threads, ⌘1 is the sidebar's thread jump again.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  expect(router.state.location.search).not.toHaveProperty("inboxItem");
  expect(onThreads(router)).toBe(true);
});

/** ⌘1–9 as thread jumps everywhere, as on desktop (T3's defaults bind them on desktop only). */
const THREAD_JUMPS = THREAD_JUMP_KEYBINDING_COMMANDS.map((command, index) => ({
  key: `mod+${index + 1}`,
  command,
}));

it("opens the sidebar's Nth thread with ⌘1–9 from the list, an open ask and the search field, and ⌥⇧⌘I comes back", async () => {
  await using env = await mountInbox({ view: "inbox", keybindings: THREAD_JUMPS });
  const { router } = env;
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/budget"));
  // The thread whose row the sidebar badges ⌘2: the second in its jump order.
  const second = () => {
    const rows = [...document.querySelectorAll<HTMLElement>("[data-sidebar-row]")];
    return `/${rows[1]!.dataset.sidebarRow!.replace(":", "/")}`;
  };
  const jumpTwo = async () => {
    const path = second();
    await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
    await vi.waitFor(() => expect(router.state.location.pathname).toBe(path));
    expect(onThreads(router)).toBe(true);
  };

  // From the Needs you list, and back to it.
  await jumpTwo();
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.search).toEqual({});
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/budget"));

  // From an open ask, folded and from its composer, and back to the ask.
  await mainRow(/Send the launch note/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await userEvent.click(itemEditor());
  await jumpTwo();
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  // Unfolded too.
  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await vi.waitFor(() => expect(useInboxUiStore.getState().expandedKey).toBe("studio/copy"));
  (document.activeElement as HTMLElement | null)?.blur();
  await jumpTwo();
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );

  // From the list's search field.
  await openFromList(router, /How much budget/);
  await act(() => router.navigate({ to: "/inbox" }));
  await userEvent.keyboard(searchKey);
  await expect.element(searchField()).toHaveFocus();
  await jumpTwo();
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(messageDispatches()).toEqual([]);
});

it("leaves ⌘1–9 to the Inbox's filter menu while it has the keyboard (r1 #10)", async () => {
  await using env = await mountInbox({ view: "inbox", keybindings: THREAD_JUMPS });
  const { router } = env;
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/budget"));
  await filterButton().click();
  await expect.element(page.getByRole("menu")).toBeVisible();
  await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
  await expect.element(page.getByRole("menu")).toBeVisible();
  expect(router.state.location.pathname).toBe("/inbox");
});

it("groups Needs you under Now and When you can over its toolbar, and keeps Refresh on inbox zero", async () => {
  const secret = threadAskingForSecret("grouped", "Deploy token", { title: "Ship the fix" });
  {
    await using _env = await mountInbox({ view: "inbox", threads: [secret], replySeen: true });
    const group = (name: string) => mainList().getByRole("region", { name, exact: true });
    await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(3));
    await vi.waitFor(() =>
      expect(rowKeys(group("Now")).toSorted()).toEqual(
        ["studio/budget", requestKey(secret)].toSorted(),
      ),
    );
    expect(rowKeys(group("When you can"))).toEqual(["studio/copy"]);
    await expect.element(mainList().getByRole("button", { name: /^Refresh/ })).toBeVisible();
    // A group with nothing in it goes.
    await pickFilter(/^Ops/, "menuitemcheckbox");
    await vi.waitFor(() => expect(group("When you can").query()).toBeNull());
  }
  await using _zero = await mountInbox({
    view: "inbox",
    board: { ...BOARD, desks: [{ ...BOARD.desks[0]!, items: [] }] },
    replySeen: true,
  });
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
  expect(searchField().query()).toBeNull();
  await expect.element(page.getByRole("button", { name: /^Refresh/ })).toBeVisible();
});

it("names an ask's own thread as its source, else its desk, never the thread answers go to", async () => {
  const otherLink = `t3-thread://v2/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`;
  const desk = BOARD.desks[0]!;
  const items = desk.items.map((item) =>
    item.id === "copy" ? { ...item, thread: otherLink } : item,
  );
  await using env = await mountInbox({
    view: "inbox",
    board: { ...BOARD, desks: [{ ...desk, items }] },
  });
  const { router } = env;
  await expect
    .element(mainRow(/Send the launch note/))
    .toMatchTextContent(new RegExp(`Send the launch note\\?.*Thread ${OTHER_THREAD.id}`));
  await expect.element(mainRow(/How much budget/)).toMatchTextContent(/hold\?.*Studio/);

  const header = () => document.querySelector("[data-fork-inbox-header]")?.textContent ?? "";
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  await vi.waitFor(() => expect(header()).toContain("from Studio"));
  expect(header()).not.toContain(`Thread ${DESK_THREAD.id}`);
  await openFromList(router, /Send the launch note\?/);
  await vi.waitFor(() => expect(header()).toContain(`from Thread ${OTHER_THREAD.id}`));
});

it("lists the Space's asks in the main panel by tab, with counts beside the tabs and in the sidebar", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  // The Space's home is the list, not a new chat.
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await expect.element(mainRow(/How much budget/)).toMatchTextContent(/hold\?.*Studio/);
  await expect.element(mainRow(/How much budget/)).toMatchTextContent("Reserve enough");
  // Its kind, priority and labels aren't in the list; labels are in the Filter menu.
  await expect.element(mainRow(/How much budget/)).not.toMatchTextContent(/Decide|Priority/);
  await expect.element(mainRow(/Send the launch note/)).not.toMatchTextContent(/press/);
  // The user's own thread with an unseen reply sits under the asks.
  await expect
    .element(page.getByRole("region", { name: "Replies" }).getByText(`Thread ${REPLY_THREAD.id}`))
    .toBeVisible();
  for (const [name, count] of [
    [/^Needs you/, chipCount(2)],
    [/^Running/, chipCount(1)],
    [/^Snoozed/, chipCount(3)],
  ] as const) {
    await expect.element(tab(name)).toMatchTextContent(count);
  }
  expect(tab(/^Parked/).query()).toBeNull();
  await expect
    .element(sections().getByRole("button", { name: /^Snoozed/ }))
    .toMatchTextContent("3");
  expect(
    sections()
      .getByRole("button", { name: /^Parked/ })
      .query(),
  ).toBeNull();

  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(acting())).toEqual(["studio/deploy"]));
  await sections()
    .getByRole("button", { name: /^Snoozed/ })
    .click();
  // A wake time first; then `when: later` and the not-ready ask, with its reason, untimed.
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual(["studio/renewal", "studio/offsite", "studio/invoice"]),
  );
  await expect.element(mainRow(/Renew the domain/)).toMatchTextContent(/Wakes /);
  await expect.element(mainRow(/Plan the offsite/)).toMatchTextContent("No wake time");
  await expect.element(mainRow(/Pay the invoice/)).toMatchTextContent("Waiting on finance");
  await expect.element(mainRow(/Pay the invoice/)).toMatchTextContent("No wake time");
  // Each list ends in a link to what closed lately, with no count while nothing has.
  const recentlyClosed = page.getByRole("button", { name: "Recently closed", exact: true });
  await expect.element(recentlyClosed).toBeVisible();
  await recentlyClosed.click();
  await expect.element(page.getByText("Nothing closed in the last 7 days")).toBeVisible();
  expect(router.state.location.search).toMatchObject({ inboxTab: "closed" });
  await expect
    .element(page.getByRole("heading", { level: 1, name: "Recently closed" }))
    .toBeVisible();
  expect(recentlyClosed.query()).toBeNull();
  // The Inbox's keys work without a legend of them in the sidebar.
  expect(page.getByRole("contentinfo", { name: "Inbox keys" }).query()).toBeNull();
  expect(page.getByText(/↑↓\s*move/).query()).toBeNull();
  expect(page.getByText(/Esc\s*list/).query()).toBeNull();
});

it("filters from one Filter menu: areas and labels as checkboxes, pills that remove them, Clear filter, per Space", async () => {
  await using _env = await mountInbox({ view: "inbox" });
  const check = (name: RegExp) => page.getByRole("menuitemcheckbox", { name });
  const pill = (name: string) => page.getByRole("button", { name: `Remove filter ${name}` });
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(2));
  // No picks: a plain Filter button and no chip row.
  await expect.element(filterButton()).toHaveAccessibleName("Filter");
  expect(page.getByRole("group", { name: "Filter by domain" }).query()).toBeNull();
  await filterButton().click();
  await expect.element(check(/^Ops/)).toMatchTextContent(/Ops\s*1$/);
  await expect.element(check(/^Money/)).toMatchTextContent(/Money\s*1$/);
  await expect.element(check(/^#press/)).toMatchTextContent(/#press\s*1$/);
  await expect
    .element(page.getByRole("menuitem", { name: "Clear filter" }))
    .toHaveAttribute("aria-disabled", "true");
  // One desk: no desk picker.
  expect(page.getByRole("menuitemradio").query()).toBeNull();

  // Checked, unchecked, and adding up.
  await check(/^Ops/).click();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget"]));
  await expect.element(check(/^Ops/)).toHaveAttribute("aria-checked", "true");
  await check(/^Money/).click();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await check(/^Money/).click();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget"]));
  await userEvent.keyboard("{Escape}");
  await expect.element(filterButton()).toHaveAccessibleName("Filter, 1 on");
  await expect.element(pill("Ops")).toBeVisible();
  expect(pill("Money").query()).toBeNull();
  // The picks narrow only the page: the sidebar counts every ask, with no filter line.
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
  expect(sections().element().textContent).not.toMatch(/ of |Filtered/);
  // Another place counts its own asks under the same pick.
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(acting())).toEqual(["studio/deploy"]));
  await filterButton().click();
  await expect.element(check(/^Ops/)).toMatchTextContent(/Ops\s*1$/);
  await expect.element(check(/^Money/)).toMatchTextContent(/Money\s*0$/);
  await userEvent.keyboard("{Escape}");
  await tab(/^Snoozed/).click();
  await expect.element(page.getByText("Nothing here matches this filter")).toBeVisible();

  // Clear filter drops every pick.
  await clearFilter();
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual(["studio/renewal", "studio/offsite", "studio/invoice"]),
  );
  expect(pill("Ops").query()).toBeNull();
  await expect.element(filterButton()).toHaveAccessibleName("Filter");

  // A label narrows too; its pill takes it off again.
  await tab(/^Needs you/).click();
  await pickFilter(/^#press/, "menuitemcheckbox");
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/copy"]));
  expect(JSON.parse(localStorage.getItem("t3code:fork:inbox-filter") ?? "{}")).toEqual({
    studio: { domains: [], labels: ["press"], desk: null },
  });
  await pill("#press").click();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  expect(JSON.parse(localStorage.getItem("t3code:fork:inbox-filter") ?? "{}")).toEqual({
    studio: { domains: [], labels: [], desk: null },
  });
});

it("filters to one desk from the Filter menu's bot picker, with its counts, remembered per Space", async () => {
  const penny = {
    name: "Penny",
    slug: "penny",
    items: [
      { id: "close", type: "decide", ask: "Close the month?", when: "now", options: ["Yes"] },
    ],
    rows: [],
    today: [],
    errors: [],
  };
  await using _env = await mountInbox({
    view: "inbox",
    board: { ...BOARD, desks: [...BOARD.desks, penny] },
  });
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual(["studio/budget", "penny/close", "studio/copy"]),
  );
  await filterButton().click();
  await expect
    .element(page.getByRole("menuitemradio", { name: /^All bots/ }))
    .toMatchTextContent(/\D3$/);
  await expect
    .element(page.getByRole("menuitemradio", { name: /^Studio/ }))
    .toMatchTextContent(/\D2$/);
  await page.getByRole("menuitemradio", { name: /^Penny/ }).click();
  await userEvent.keyboard("{Escape}");

  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["penny/close"]));
  await expect.element(page.getByRole("button", { name: "Remove filter Penny" })).toBeVisible();
  await expect.element(filterButton()).toHaveAccessibleName("Filter, 1 on");
  // The sidebar's counts stay whole, as with the domain and label picks.
  await expect.element(tab(/^Snoozed/)).toMatchTextContent(chipCount(3));
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(3));
  expect(JSON.parse(localStorage.getItem("t3code:fork:inbox-filter") ?? "{}")).toEqual({
    studio: { domains: [], labels: [], desk: "penny" },
  });
  await clearFilter();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(3));
  expect(page.getByRole("button", { name: "Remove filter Penny" }).query()).toBeNull();
});

it("marks an ask read once opened, and shows its unsent answer until it is sent", async () => {
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  useComposerDraftStore.getState().setPrompt(deskRef, "");
  {
    await using env = await mountInbox({ view: "inbox" });
    const { router } = env;
    const unread = (name: RegExp) => mainRow(name).getByRole("img", { name: "Unread" });
    const draft = (name: RegExp) => mainRow(name).getByText("Unsent draft");
    await expect.element(unread(/How much budget/)).toBeVisible();
    await expect.element(unread(/Send the launch note/)).toBeVisible();
    expect(draft(/How much budget/).query()).toBeNull();

    await mainRow(/How much budget/).click();
    await vi.waitFor(() =>
      expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
    );
    await userEvent.click(itemEditor());
    await insertText("Half an answer");
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
    await expect.element(draft(/How much budget/)).toBeVisible();
    expect(unread(/How much budget/).query()).toBeNull();
    await expect.element(unread(/Send the launch note/)).toBeVisible();
  }

  // Both outlive a reload, though the ask's answers go to another thread since.
  const moved = structuredClone(BOARD);
  const items: Array<{ id: string; thread?: string }> = moved.desks[0]!.items;
  items.find(({ id }) => id === "budget")!.thread =
    `t3-thread://v2/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`;
  await using env = await mountInbox({ view: "inbox", board: moved, keepDevice: true });
  const { router } = env;
  const budget = () => mainRow(/How much budget/);
  await expect.element(budget().getByText("Unsent draft")).toBeVisible();
  expect(budget().getByRole("img", { name: "Unread" }).query()).toBeNull();
  await budget().click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await expect.element(itemEditor()).toHaveTextContent("Half an answer");
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([{ text: "Board budget: Half an answer" }]),
  );
  await act(() => router.navigate({ to: "/inbox" }));
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(acting())).toContain("studio/budget"));
  expect(budget().getByText("Unsent draft").query()).toBeNull();
});

/** Shows a place highlighted by its background alone: no ring, inset border, left bar or outline. */
function expectPlainHighlight(element: Element) {
  const style = getComputedStyle(element);
  expect(style.boxShadow).toBe("none");
  expect(style.borderLeftWidth).toBe("0px");
  expect(style.outlineStyle === "none" || style.outlineWidth === "0px").toBe(true);
  expect(getComputedStyle(element, "::before").content).toBe("none");
  expect(style.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
}

it("marks the row with keyboard focus with the app's ring, and the open place by its background alone", async () => {
  await using env = await mountInbox({ view: "inbox" });
  // The main list's row focused from the keyboard.
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/budget"));
  await userEvent.keyboard("{ArrowDown}");
  expect(focusedKey()).toBe("studio/copy");
  // Its whole row is the box, Wake now included.
  const row = document.activeElement!.closest('[role="listitem"]')!.getBoundingClientRect();
  const ring = getComputedStyle(document.activeElement!, "::after");
  expect(ring.boxShadow).toMatch(/ 0px 0px 0px 1px inset/);
  expect([ring.width, ring.height]).toEqual([`${row.width}px`, `${row.height}px`]);
  // The open place in the sidebar, which keeps it while one of its asks is open.
  await vi.waitFor(() => expectPlainHighlight(tab(/^Needs you/).element()));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(tab(/^Needs you/)).toHaveAttribute("aria-current", "page");
  await vi.waitFor(() => expectPlainHighlight(tab(/^Needs you/).element()));
});

it("opens an ask's address on the Inbox page over its thread, as its row does", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await act(() => router.navigate({ to: "/inbox", search: { inboxItem: "studio/budget" } }));
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" });
  await expect.element(itemEditor()).toBeVisible();
});

it("steps to the previous and next ask from ↑ and ↓ beside Snooze, in the step keys' order, off at either end", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const step = (name: "Previous ask" | "Next ask") =>
    page.getByRole("button", { name, exact: true });
  const open = (key: string) =>
    vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: key }));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await mainRow(/How much budget/).click();
  await open("studio/budget");
  await expect.element(step("Previous ask")).toBeDisabled();
  await expect.element(step("Next ask")).toBeEnabled();
  // Their keys show in their tooltips.
  expect(step("Next ask").element().textContent).toBe("");
  await expect.element(step("Next ask")).toHaveAttribute("aria-keyshortcuts");
  await step("Next ask").hover();
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="tooltip-popup"]')?.textContent).toMatch(
      /^Next ask.*\]/,
    ),
  );
  await step("Next ask").click();
  await open("studio/copy");
  await step("Previous ask").click();
  await open("studio/budget");

  // Snoozed's last ask has no next; its tab stays.
  await tab(/^Snoozed/).click();
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual(["studio/renewal", "studio/offsite", "studio/invoice"]),
  );
  await mainRow(/Pay the invoice/).click();
  await open("studio/invoice");
  await expect.element(step("Next ask")).toBeDisabled();
  await step("Previous ask").click();
  await open("studio/offsite");
  expect(router.state.location.search).toMatchObject({ inboxTab: "snoozed" });

  // An ask its tab no longer lists (filtered out here) steps in as the keys do: ↓ to the first
  // row, ↑ to the last, its reply.
  await act(() => router.navigate({ to: "/inbox" }));
  await pickFilter(/^Ops/, "menuitemcheckbox");
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget"]));
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id },
      search: { inboxItem: "studio/copy" },
    }),
  );
  await expect.element(step("Next ask")).toBeEnabled();
  await step("Next ask").click();
  await open("studio/budget");
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id },
      search: { inboxItem: "studio/copy" },
    }),
  );
  await step("Previous ask").click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${REPLY_THREAD.id}`),
  );
});

it("swaps a row's labels and age for Snooze, Open thread and ⋯ on hover", async () => {
  await using _env = await mountInbox({ view: "inbox" });
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  const item = mainList()
    .getByRole("listitem")
    .filter({ hasText: /Send the launch note/ });
  const meta = () => item.element().querySelector<HTMLElement>("[data-inbox-row-meta]")!;
  const snooze = item.getByRole("button", { name: /^Snooze Send the launch note/ });
  const more = item.getByRole("button", { name: /^More for Send the launch note/ });
  /** The button a click on `target` would reach. */
  const hit = (target: Element) => {
    const box = target.getBoundingClientRect();
    return document
      .elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      ?.closest("button");
  };
  expect(getComputedStyle(meta()).visibility).toBe("visible");
  // Unseen, they leave their place to the row.
  const main = mainRow(/Send the launch note/).element();
  expect([snooze, more].map((button) => hit(button.element()))).toEqual([main, main]);
  await userEvent.hover(mainRow(/Send the launch note/));
  await vi.waitFor(() => expect(getComputedStyle(meta()).visibility).toBe("hidden"));
  await expect.element(snooze).toBeVisible();
  await expect
    .element(item.getByRole("button", { name: /^Open the thread of Send the launch note/ }))
    .toBeVisible();
  await snooze.click();
  await expect.element(page.getByRole("menuitem", { name: /^Tomorrow/ })).toBeVisible();
  await userEvent.keyboard("{Escape}");
});

it("keeps a snoozed row's ask readable at phone width, its labels, wake time and Wake now below it", async () => {
  const desk = BOARD.desks[0]!;
  await using env = await mountInbox({
    view: "inbox",
    board: {
      ...BOARD,
      desks: [
        {
          ...desk,
          items: desk.items.map((item) =>
            item.id === "copy" ? { ...item, labels: ["urgent", "billing"] } : item,
          ),
        },
      ],
    },
  });
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/copy", "studio/budget"]));
  await moveFromRowMenu("Send the launch note?", "Snooze", "Tomorrow 9 AM");
  await vi.waitFor(() => expect(sentBoardAnswers()).toHaveLength(1));
  await page.viewport(360, 800);
  onTestFinished(() => page.viewport(1400, 900));
  await act(() => env.router.navigate({ to: "/inbox", search: { inboxTab: "snoozed" } }));
  const item = mainList()
    .getByRole("listitem")
    .filter({ hasText: /Send the launch note/ });
  await expect.element(item.getByRole("button", { name: "Wake now" })).toBeVisible();
  await expect.element(item).toMatchTextContent(/Wakes tomorrow 9:00\sAM/);
  const width = (text: string) =>
    Math.max(
      ...item
        .getByText(text, { exact: true })
        .elements()
        .map((element) => element.getBoundingClientRect().width),
    );
  expect(width("Send the launch note?")).toBeGreaterThan(120);
  expect(width("Studio")).toBeGreaterThan(30);
});

it("shows an open ask alone in the main panel, N of M with ↑ and ↓, and Escape back to its list", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(2));
  const shape = sidebarShape();
  const position = () => document.querySelector("[data-inbox-ask-position]")?.textContent;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  // Its tab lists its two asks, then the reply under them.
  await vi.waitFor(() => expect(position()).toBe("1 of 3"));
  expect(mainList().query()).toBeNull();
  // The sidebar keeps its shape: no list of the tab's asks opens in it.
  expect(sidebarShape()).toEqual(shape);
  expect(page.getByRole("list", { name: "Needs you", exact: true }).query()).toBeNull();
  await expect.element(tab(/^Needs you/)).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Next ask", exact: true }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await vi.waitFor(() => expect(position()).toBe("2 of 3"));
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/copy"));
  expect(sidebarShape()).toEqual(shape);
});

it("answers by button into the item's thread, moves it to In flight and opens the next item", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget should each request hold\?/).click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
  });
  const card = page.getByRole("article", { name: "Ask" });
  await expect
    .element(card.getByText("Reserve enough for the largest expected request."))
    .toBeVisible();
  await expect.element(card.getByText(/^Requests above the limit fail\./)).toBeVisible();
  // History stays folded; the recommended answer is the filled one, each with its key.
  expect(card.getByText("Raised twice last month.").query()).not.toBeVisible();
  const recommended = card.getByRole("button", { name: /^Use the maximum/ });
  await expect.element(recommended).toBeVisible();
  expect(recommended.element().getAttribute("aria-keyshortcuts")).toBe("1");
  await expect.element(recommended).toMatchTextContent(/Use the maximum.*1$/);
  expect(
    card
      .getByRole("button", { name: /^Add a safety margin/ })
      .element()
      .getAttribute("aria-keyshortcuts"),
  ).toBe("2");
  // Nothing lies over the ask's text: the banner names the thread, its tooltip the model.
  expect(document.querySelector("[data-fork-inbox-composer-bar]")!.textContent).toBe("");
  await vi.waitFor(() =>
    expect(answerBanner()?.textContent).toContain(`in Thread ${DESK_THREAD.id}`),
  );
  await userEvent.hover(answerBanner()!);
  await expect.element(page.getByText("Model: GPT-5.4")).toBeVisible();
  await userEvent.unhover(answerBanner()!);

  await recommended.click();
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([
      { threadId: DESK_THREAD.id, text: "Board budget: Use the maximum" },
    ]),
  );
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));
  await expect
    .element(sections().getByRole("button", { name: /^Running/ }))
    .toMatchTextContent("2");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(card.getByText("The draft is ready.")).toBeVisible();
});

it("answers with typed text and an image from the thread's composer, in a draft of the item's own", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  // The desk thread's own draft is not the item's.
  useComposerDraftStore.getState().setPrompt(deskRef, "my own note");
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  const editor = page.getByRole("textbox", {
    name: `Message Thread ${DESK_THREAD.id}`,
    exact: true,
  });
  await expect.element(editor).toBeVisible();
  await expect.element(editor).not.toMatchTextContent("my own note");

  await userEvent.click(editor);
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
  editor
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
  // Shift+Enter is a new line, as in chat; Enter sends.
  await insertText("Ship it");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
  await insertText("on Friday");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([
      {
        threadId: DESK_THREAD.id,
        text: "Board copy: Ship it\non Friday",
        attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
      },
    ]),
  );
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));
  expect(readComposerDraftPrompt(deskRef)).toBe("my own note");
  // An answered item takes no second answer.
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
});

it("says what the composer's send does in a banner, with the ask's prefix only in its tooltip", async () => {
  // A desk thread of its own: an earlier Escape would have dismissed the shared one's suggestion.
  const desk = threadWithHistory("suggest", 1);
  const board = {
    ...BOARD,
    desks: [{ ...BOARD.desks[0]!, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${desk.id}` }],
  };
  // The provider predicts the next prompt in the desk's style, `Board <id>: …`.
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId: desk.runs[0]!.id, text: "Board promoteDec17: Ship it" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  await using env = await mountInbox({
    threads: [desk],
    board,
    settings: { promptSuggestionsEnabled: true },
  });
  const { router } = env;
  // As a plain chat, the desk thread offers it.
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: desk.id },
    }),
  );
  await expect.element(page.getByRole("button", { name: "Use suggested prompt" })).toBeVisible();

  await tab(/^Needs you/).click();
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await vi.waitFor(() =>
    expect(answerBanner()?.textContent).toBe(
      `Answering: Send the launch note? · in Thread ${desk.id}`,
    ),
  );
  // No ask id anywhere: not in the banner, the composer, or a predicted prompt.
  expect(page.getByRole("button", { name: "Use suggested prompt" }).query()).toBeNull();
  expect(document.body.innerText).not.toMatch(/Board \w+:/);

  await page.getByText("Answering:", { exact: true }).hover();
  await expect.element(page.getByText("Sends as “Board copy:” and your text")).toBeVisible();

  // Once answered, the next ask's banner takes over.
  await page.getByRole("article", { name: "Ask" }).getByRole("button", { name: /^Hold/ }).click();
  await vi.waitFor(() => expect(sentBoardAnswers()).toMatchObject([{ text: "Board copy: Hold" }]));
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await vi.waitFor(() =>
    expect(answerBanner()?.textContent).toMatch(/^Answering: How much budget/),
  );
  // A long ask truncates before where its answer goes.
  await page.viewport(420, 900);
  const destination = answerBanner()!.lastElementChild!;
  const clip = answerBanner()!.parentElement!;
  await vi.waitFor(() =>
    expect(destination.getBoundingClientRect().right).toBeLessThanOrEqual(
      clip.getBoundingClientRect().right + 1,
    ),
  );
  expect(destination.getBoundingClientRect().width).toBeGreaterThan(20);
});

/** On the open ask's card, why it is back after an answer. */
const returnedNote = () =>
  page
    .getByRole("article", { name: "Ask" })
    .getByRole("paragraph")
    .filter({ has: page.getByRole("link", { name: /^you answered/ }) });

/** BOARD with the budget ask's answers going to this thread. */
const budgetIn = (threadId: ThreadId) => {
  const board = structuredClone(BOARD);
  const budget = board.desks[0]!.items.find((item) => item.id === "budget")!;
  Object.assign(budget, { thread: `t3-thread://v2/${ENVIRONMENT_ID}/${threadId}` });
  return board;
};

/** Answers Budget from the list, which opens the next ask under its bar; the bar's thread link. */
async function answerBudgetForBar(router: Awaited<ReturnType<typeof mountInbox>>["router"]) {
  await mainRow(/How much budget/).click();
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  return page.getByRole("status").filter({ hasText: "Sent to" }).getByRole("link");
}

const answerBanner = () => document.querySelector<HTMLElement>("[data-fork-inbox-answer-banner]");

it("says where a button's answer went above the next ask, and opens that thread from it", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  const notice = page.getByRole("status").filter({ hasText: "Sent to" });
  await expect.element(notice).toMatchTextContent("Sent to");
  await expect.element(notice).toMatchTextContent("How much budget should each request hold?");
  // Dismiss's corners are concentric with it, evenly inset top and bottom.
  const radius = (element: Element) => Number.parseFloat(getComputedStyle(element).borderRadius);
  const bar = notice.element();
  const dismiss = notice.getByRole("button", { name: "Dismiss" }).element();
  expect(radius(dismiss)).toBe(
    radius(bar) - 1 - Number.parseFloat(getComputedStyle(bar).paddingTop),
  );
  const [barBox, dismissBox] = [bar.getBoundingClientRect(), dismiss.getBoundingClientRect()];
  expect(dismissBox.top - barBox.top).toBeCloseTo(barBox.bottom - dismissBox.bottom, 1);

  // The thread's name, with the key after it, is the one way there; the ask's text isn't a link.
  const link = notice.getByRole("link");
  await expect.element(link).toHaveAccessibleName(`Thread ${DESK_THREAD.id}`);
  expect(link.element().querySelector("[data-slot=kbd]")).not.toBeNull();
  expect(notice.getByRole("button").elements()).toEqual([dismiss]);
  await link.hover();
  await expect.element(page.getByText(`Open Thread ${DESK_THREAD.id}`)).toBeVisible();
  await link.click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
    expect(router.state.location.search).not.toHaveProperty("inboxItem");
  });
  // In Threads, where the thread can be stopped.
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
});

it("cuts a long thread name in the Sent to bar before the ask's text, and links a thread it can't name", async () => {
  const title =
    "A thread whose name runs on well past anything the bar could ever show whole ".repeat(4);
  const long: FakeThread = { ...threadWithHistory("long-name", 1), title };
  await using env = await mountInbox({
    view: "inbox",
    threads: [long],
    board: budgetIn(long.id),
  });
  const link = await answerBudgetForBar(env.router);
  await expect.element(link).toHaveAccessibleName(title.trim());
  const label = link.element().querySelector("[data-slot=context-chip-label]")!;
  expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
  const ask = page
    .getByRole("status")
    .filter({ hasText: "Sent to" })
    .getByText("How much budget should each request hold?");
  expect(ask.element().getBoundingClientRect().width).toBeGreaterThan(80);

  updateFakeThread({ ...long, title: "" });
  await expect.element(link).not.toHaveAccessibleName(title.trim());
  await expect.element(link).toBeVisible();
});

it.each([
  { how: "the link", queued: false },
  { how: "the key", queued: false },
  { how: "the link", queued: true },
])(
  "opens the chat at the message just sent by $how, not where it was last read (queued: $queued)",
  async ({ how, queued }) => {
    // A name of its own: read positions outlive a mount.
    const name = `long-${how.replace(" ", "-")}-${queued}`;
    const thread: FakeThread = { ...threadWithHistory(name, 14), projectId: OTHER_PROJECT };
    // Another Space's thread, left scrolled up.
    await using env = await mountInbox({
      view: "threads",
      threads: [thread],
      board: budgetIn(thread.id),
    });
    const { router } = env;
    const scroller = () => document.querySelector<HTMLElement>(".messages-timeline-scroll");
    const atEnd = () => {
      const node = scroller()!;
      return node.scrollHeight - node.clientHeight - node.scrollTop <= 1;
    };
    const openLong = () =>
      act(() =>
        router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
        }),
      );
    await openLong();
    await expect.element(page.getByText(`${name}: question 13`)).toBeVisible();
    await userEvent.wheel(page.elementLocator(scroller()!), { delta: { y: -8_000 } });
    await expect.element(page.getByText(`${name}: question 0`, { exact: true })).toBeVisible();
    await act(() => router.navigate({ to: "/inbox" }));
    await openLong();
    await expect.element(page.getByText(`${name}: question 0`, { exact: true })).toBeVisible();
    expect(atEnd()).toBe(false);
    await spaceDot(/^Studio/).click();
    await act(() => router.navigate({ to: "/inbox" }));

    const link = await answerBudgetForBar(router);
    if (!queued) {
      // The bot took it, and replied at length since.
      const [sent] = messageDispatches();
      const [user, reply] = threadWithHistory("long-new", 1).items;
      updateFakeThread(
        {
          ...thread,
          items: [
            ...thread.items,
            {
              ...user!,
              threadId: thread.id,
              ordinal: 100,
              runId: thread.runs.at(-1)!.id,
              messageId: sent!.messageId,
              text: sent!.text,
            } as (typeof thread.items)[number],
            {
              ...reply!,
              threadId: thread.id,
              ordinal: 101,
              runId: thread.runs.at(-1)!.id,
              text: "On it.\n\n".repeat(80),
            } as (typeof thread.items)[number],
          ],
        },
        { detail: true },
      );
    }
    if (how === "the link") await link.click();
    else await userEvent.keyboard("{ControlOrMeta>}{Alt>}o{/Alt}{/ControlOrMeta}");
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`),
    );
    if (queued) {
      await vi.waitFor(() => expect(atEnd()).toBe(true));
      expect(page.getByText("The cited response is unavailable").query()).toBeNull();
      return;
    }
    // The reveal scrolls smoothly, for a second or two over a long chat.
    const landed = async () => {
      await expect.element(page.getByText("Use the maximum")).toBeInViewport();
      await vi.waitFor(
        () => {
          const message = document.querySelector("[data-citation-highlighted]");
          expect(message).not.toBeNull();
          expect(message!.textContent).toContain("Use the maximum");
          const [box, view] = [
            message!.getBoundingClientRect(),
            scroller()!.getBoundingClientRect(),
          ];
          expect(box.top).toBeGreaterThanOrEqual(view.top);
          expect(box.bottom).toBeLessThanOrEqual(view.bottom);
        },
        { timeout: 5_000 },
      );
    };
    await landed();
    // Back returns to the ask the bar was on.
    await act(() => router.history.back());
    await vi.waitFor(() =>
      expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
    );

    // The answered ask, open over that same chat and scrolled up: the key goes to the message there.
    await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "running" } }));
    await mainRow(/How much budget/).click();
    await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
    await vi.waitFor(() => expect(scroller()).not.toBeNull());
    // The chat may still be settling at its remembered place, which a scroll doesn't move.
    await vi.waitFor(async () => {
      await userEvent.wheel(page.elementLocator(scroller()!), { delta: { y: -8_000 } });
      expect(scroller()!.scrollTop).toBeLessThan(100);
    });
    await userEvent.keyboard("{ControlOrMeta>}{Alt>}o{/Alt}{/ControlOrMeta}");
    await vi.waitFor(() => expect(router.state.location.search).not.toHaveProperty("inboxItem"));
    await landed();
  },
);

it("shows the Sent to bar only right after its send: never on another ask, nor again on any", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  const bar = () => document.querySelector("[data-fork-inbox-sent]");
  const open = (key: string) =>
    vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: key }));
  await mainRow(/Send the launch note\?/).click();
  await userEvent.click(itemEditor());
  await insertText("Ship it");
  await userEvent.keyboard("{Enter}");
  await open("studio/budget");
  await expect
    .element(page.getByRole("status").filter({ hasText: "Sent to" }))
    .toMatchTextContent("Send the launch note?");

  // Another ask, opened from here, shows no bar, and neither does the one it showed on, again.
  await openFromList(router, /How much budget/);
  await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "snoozed" } }));
  await mainRow(/Plan the offsite/).click();
  await open("studio/offsite");
  await expect.element(card.getByRole("heading", { name: "Plan the offsite" })).toBeVisible();
  expect(bar()).toBeNull();
  await act(() => router.navigate({ to: "/inbox" }));
  await mainRow(/How much budget/).click();
  await open("studio/budget");
  await expect
    .element(card.getByText("Reserve enough for the largest expected request."))
    .toBeVisible();
  expect(bar()).toBeNull();

  // The answered ask, opened again from Running, keeps its plain record of where it went.
  await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "running" } }));
  await mainRow(/Send the launch note\?/).click();
  await open("studio/copy");
  await expect.element(card).toMatchTextContent(/Ship it\s*Sent .+ to/);
  expect(bar()).toBeNull();
  // The last-answer key opens that ask's own answer there.
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}o{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
    expect(router.state.location.search).not.toHaveProperty("inboxItem");
  });
});

it("hides the Sent to bar after its time on screen, held while hovered, and the key still opens its thread", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  // The test's clock, running on with real time, so the app works as usual meanwhile.
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  const card = page.getByRole("article", { name: "Ask" });
  const bar = page.getByRole("status").filter({ hasText: "Sent to" });
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(bar).toMatchTextContent("How much budget should each request hold?");
  await userEvent.hover(bar);
  await act(() => vi.advanceTimersByTime(30_000));
  await expect.element(bar).toBeVisible();
  await userEvent.hover(card.getByRole("heading", { name: "Send the launch note?" }));
  await act(() => vi.advanceTimersByTime(4_000));
  await expect.element(bar).toBeVisible();
  await act(() => vi.advanceTimersByTime(4_000));
  await vi.waitFor(() => expect(bar.query()).toBeNull());

  // Gone, it leaves the last-answer key working: it opens the last answer's thread.
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}o{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
    expect(router.state.location.search).not.toHaveProperty("inboxItem");
  });
});

it("opens an answered ask's own answer by key, not a later answer's", async () => {
  const otherLink = `t3-thread://v2/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`;
  const desk = BOARD.desks[0]!;
  const items = desk.items.map((item) =>
    item.id === "copy" ? { ...item, thread: otherLink } : item,
  );
  await using env = await mountInbox({
    view: "inbox",
    board: { ...BOARD, desks: [{ ...desk, items }] },
  });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await card.getByRole("button", { name: /^Send it/ }).click();
  await vi.waitFor(() =>
    expect(sentBoardAnswers().map((command) => command.threadId)).toEqual([
      DESK_THREAD.id,
      OTHER_THREAD.id,
    ]),
  );

  // Answered last, it lands on the emptied list: no bar names the earlier send, and the key
  // opens the answer that just went out.
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(page.getByText(/^Sent to/).query()).toBeNull();
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}o{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`);
    expect(router.state.location.search).not.toHaveProperty("inboxItem");
  });

  // The earlier ask, opened again, has no bar; the key opens its own answer's thread.
  await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "running" } }));
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await expect.element(card).toMatchTextContent(/Use the maximum\s*Sent .+ to/);
  expect(document.querySelector("[data-fork-inbox-sent]")).toBeNull();
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}o{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
    expect(router.state.location.search).not.toHaveProperty("inboxItem");
  });
});

/** An element's box once two reads in a row agree, so a settling layout isn't read. */
async function settledBox(element: () => Element | null) {
  const read = () => JSON.stringify(element()?.getBoundingClientRect() ?? null);
  let last: string | undefined;
  await vi.waitFor(() => {
    const next = read();
    const still = next === last;
    last = next;
    expect(still).toBe(true);
  });
  return JSON.parse(last!) as DOMRect | null;
}

it("floats the Sent to bar just above the composer, or a card alone's foot, moving nothing as it comes and goes", async () => {
  const region = {
    id: "region",
    type: "decide",
    ask: "Pick a region?",
    when: "now",
    options: ["East*", "West"],
  };
  const board = {
    ...BOARD,
    desks: [{ ...BOARD.desks[0]!, items: [...BOARD.desks[0]!.items, region] }],
  };
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  const card = () => document.querySelector('article[aria-label="Ask"]');
  const composer = () => document.querySelector('[data-chat-composer-main-surface="true"]');
  const bar = page.getByRole("status").filter({ hasText: "Sent to" });
  const boxes = async () => ({
    card: await settledBox(card),
    composer: await settledBox(composer),
  });
  const open = async (ask: RegExp, key: string) => {
    await act(() => router.navigate({ to: "/inbox" }));
    await mainRow(ask).click();
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: key }));
    await expect.element(page.getByRole("heading", { name: ask })).toBeVisible();
  };
  // Answers `ask`, which opens `next` under the bar.
  const answer = async (ask: RegExp, key: string, option: RegExp, next: string) => {
    await open(ask, key);
    await page.getByRole("button", { name: option }).click();
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: next }));
    await expect.element(bar).toMatchTextContent(ask);
  };

  // Over a thread: the ask and the composer sit where they did before, during and after it.
  await open(/Pick a region/, "studio/region");
  const before = await boxes();
  expect(before.card).not.toBeNull();
  expect(before.composer).not.toBeNull();
  await answer(/How much budget/, "studio/budget", /^Use the maximum/, "studio/region");
  const during = await boxes();
  const shown = bar.element().getBoundingClientRect();
  expect(shown.bottom).toBeLessThanOrEqual(during.composer!.top);
  expect(shown.left).toBeGreaterThanOrEqual(during.composer!.left - 1);
  expect(shown.right).toBeLessThanOrEqual(during.composer!.right + 1);
  await bar.getByRole("button", { name: "Dismiss" }).click();
  await vi.waitFor(() => expect(bar.query()).toBeNull());
  const after = await boxes();
  expect(during).toEqual(before);
  expect(after).toEqual(before);

  // A card alone, with no composer, shows it just above its reply, and the card doesn't move.
  routeToNewThread("studio/copy");
  await open(/Send the launch note/, "studio/copy");
  expect(router.state.location.pathname).toBe("/inbox");
  expect(composer()).toBeNull();
  const alone = await settledBox(card);
  await answer(/Pick a region/, "studio/region", /^East/, "studio/copy");
  expect(await settledBox(card)).toEqual(alone);
  const above = bar.element().getBoundingClientRect();
  const reply = dockedReply()!.getBoundingClientRect();
  expect(above.bottom).toBeLessThanOrEqual(reply.top);
  expect(reply.top - above.bottom).toBeLessThan(24);
  await bar.getByRole("button", { name: "Dismiss" }).click();
  await vi.waitFor(() => expect(bar.query()).toBeNull());
  expect(await settledBox(card)).toEqual(alone);
});

/** Mounts with Copy answered in `copyThread`, then answers Budget, which opens Copy under its bar. */
async function answerBudgetIntoCopy(copyThread: FakeThread) {
  const desk = BOARD.desks[0]!;
  const copyLink = `t3-thread://v2/${ENVIRONMENT_ID}/${copyThread.id}`;
  const items = desk.items.map((item) =>
    item.id === "copy" ? { ...item, thread: copyLink } : item,
  );
  const env = await mountInbox({
    view: "inbox",
    threads: copyThread === OTHER_THREAD ? [] : [copyThread],
    board: { ...BOARD, desks: [{ ...desk, items }] },
  });
  const card = page.getByRole("article", { name: "Ask" });
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect
    .element(page.getByRole("status").filter({ hasText: "Sent to" }))
    .toMatchTextContent("How much budget should each request hold?");
  return env;
}

it("retires the Sent to bar when the open ask is answered from a link card in its conversation", async () => {
  const history = threadWithHistory("linker", 1);
  const linker: FakeThread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, text: "[Launch note](t3-board://studio/copy)" }
        : item,
    ),
  };
  await using env = await answerBudgetIntoCopy(linker);
  const { router } = env;
  await page.getByRole("button", { name: /^Show full conversation/ }).click();
  const linkCard = () => document.querySelector(`[data-fork-board-card="studio/copy"]`);
  await vi.waitFor(() => expect(linkCard()).not.toBeNull());
  const inline = () => page.elementLocator(linkCard()!);
  await inline().getByRole("button", { name: "Send the launch note?" }).click();
  await inline()
    .getByRole("button", { name: /^Send it/ })
    .click();
  await vi.waitFor(() =>
    expect(sentBoardAnswers().map((command) => command.threadId)).toEqual([
      DESK_THREAD.id,
      linker.id,
    ]),
  );

  // The bar named Budget's send; the newer answer retires it, and the key opens that answer.
  await vi.waitFor(() =>
    expect(page.getByRole("status").filter({ hasText: "Sent to" }).query()).toBeNull(),
  );
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}o{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${linker.id}`);
    expect(router.state.location.search).not.toHaveProperty("inboxItem");
  });
});

it("retires the Sent to bar when the last ask is snoozed, landing on its emptied list", async () => {
  await using env = await answerBudgetIntoCopy(OTHER_THREAD);
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("menuitem", { name: "No wake time", exact: true }).click();
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([
      { threadId: DESK_THREAD.id },
      { threadId: OTHER_THREAD.id, text: "Board copy: Park" },
    ]),
  );
  await vi.waitFor(() => expect(env.router.state.location.pathname).toBe("/inbox"));
  expect(env.router.state.location.search).not.toHaveProperty("inboxItem");
  expect(page.getByText(/^Sent to/).query()).toBeNull();
});

it("drops a Sent bar whose advance another page beat, so a later visit to its ask shows none", () => {
  const resolved: Array<() => void> = [];
  const router = {
    state: {
      location: { href: "/e/desk?inboxItem=studio/budget", search: { inboxItem: "studio/budget" } },
    },
    subscribe: (_event: string, listener: () => void) => {
      resolved.push(listener);
      return () => {};
    },
  };
  const go = (href: string, search: Record<string, string>) => {
    router.state.location = { href, search: search as typeof router.state.location.search };
    for (const listener of resolved) listener();
  };
  const stop = startSentNoticeTracking(router as unknown as AnyRouter);
  onTestFinished(() => {
    stop();
    useInboxUiStore.setState({ sentNotice: null });
  });
  const notice = {
    answeredKey: "studio/budget",
    nextKey: "studio/copy",
    spaceId: readActiveSpaceViewKey(),
    href: null,
  };
  useInboxUiStore.setState({ sentNotice: notice });

  // A settings change while still on the answered ask leaves the advance pending.
  updateForkSettings({ inboxShortcuts: { ...readForkSettings().inboxShortcuts } });
  expect(useInboxUiStore.getState().sentNotice).toEqual(notice);
  // The list resolves first: the advance lost, and its bar goes with it.
  go("/inbox", {});
  expect(useInboxUiStore.getState().sentNotice).toBeNull();
  go("/e/desk?inboxItem=studio/copy", { inboxItem: "studio/copy" });
  expect(useInboxUiStore.getState().sentNotice).toBeNull();
});

it("shows where the last answer went only on the ask it advanced to, in its Space", async () => {
  const travel = {
    name: "Other",
    slug: "other",
    thread: DESK_LINK,
    items: [{ id: "travel", type: "decide", ask: "Book travel?", when: "now", options: ["Yes"] }],
    rows: [],
    today: [],
    errors: [],
  };
  await using env = await mountInbox({
    view: "inbox",
    board: { ...BOARD, desks: [...BOARD.desks, travel] },
  });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  const strip = () => page.getByRole("status").filter({ hasText: "Sent to" });
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(strip()).toMatchTextContent("How much budget should each request hold?");

  // Another Space's ask, opened without going Back, shows nothing of Studio's answer.
  localStorage.removeItem("t3code:fork:space-last-threads");
  await spaceDot(/^Elsewhere/).click();
  await openFromList(router, /Book travel/);
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "other/travel" }),
  );
  await expect.element(card.getByRole("heading", { name: "Book travel?" })).toBeVisible();
  expect(strip().query()).toBeNull();
});

/** BOARD with budget the only ask in Needs you. */
const lastAskBoard = () => {
  const board = structuredClone(BOARD);
  board.desks[0]!.items = board.desks[0]!.items.filter((item) => item.id !== "copy");
  return board;
};

/** Opens budget, the last ask in Needs you, over the desk's thread. */
async function openLastAsk(router: AnyRouter) {
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
}

/** Needs you's list with no ask left in it: inbox zero. */
async function expectInboxZero(router: AnyRouter) {
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.search).toEqual({});
  await expect.element(page.getByRole("heading", { level: 1, name: "Needs you" })).toBeVisible();
  expect(mainAsks().query()).toBeNull();
}

it("shows inbox zero's scene for the time of day, today's closes and a snoozed pill that opens Snoozed", async () => {
  const board = lastAskBoard();
  Object.assign(board.desks[0]!, {
    done: [
      {
        id: "logo",
        ask: "Pick the logo",
        summary: "Went with the round one.",
        type: "decide",
        labels: [],
        thread: DESK_LINK,
        closedAt: "2026-12-21T12:06:00.000Z",
      },
    ],
  });
  // Without fake timers this pins only the date, a minute after the close, for the screen's pick
  // and its count; before the app loads, which keeps the day it opened on.
  const now = "2026-12-21T12:07:00.000Z";
  using _clock = { [Symbol.dispose]: () => void vi.useRealTimers() };
  vi.setSystemTime(new Date(now));
  await using env = await mountInbox({ view: "inbox", board, replySeen: true });
  const { router } = env;
  await openLastAsk(router);
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await expectInboxZero(router);
  const zero = document.querySelector<HTMLElement>("[data-inbox-zero]")!;
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
  await expect.element(page.getByText("1 closed today")).toBeVisible();
  // Picked by the sun where the Mac's clock is set, as the screen opened.
  expect(zero.dataset.variant).toBe(inboxZeroVariant(Date.parse(now), systemTimeZone()));
  // The intro ends: no animation repeats or runs on.
  for (const animation of zero.getAnimations({ subtree: true })) {
    expect(animation.effect?.getTiming().iterations).toBe(1);
  }
  // Its ids are its own.
  const ids = [...zero.querySelectorAll("[id]")].map((node) => node.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.every((id) => id.length > 0 && !id.includes(":"))).toBe(true);
  // The Space's snoozed asks, then the way to Recently closed.
  const pill = page.getByText("3 snoozed");
  await expect.element(pill).toBeVisible();
  const recentlyClosed = page.getByRole("button", { name: "Recently closed", exact: true });
  await expect.element(recentlyClosed).toBeVisible();
  expect(
    pill.element().compareDocumentPosition(recentlyClosed.element()) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await page.getByRole("button", { name: "View", exact: true }).click();
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "snoozed" }));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(3));
});

it("shows no snoozed pill on inbox zero while nothing is snoozed", async () => {
  const board = lastAskBoard();
  board.desks[0]!.items = board.desks[0]!.items.filter(
    (item) => item.id === "budget" || item.id === "deploy",
  );
  await using env = await mountInbox({ view: "inbox", board, replySeen: true });
  const { router } = env;
  await openLastAsk(router);
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await expectInboxZero(router);
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
  expect(document.querySelector("[data-inbox-zero-snoozed]")).toBeNull();
  expect(page.getByRole("button", { name: "View", exact: true }).query()).toBeNull();
  expect(page.getByText(/closed today/).query()).toBeNull();
});

it("lands on inbox zero once the last ask in Needs you is answered by a button", async () => {
  // Its reply read, Needs you holds the ask alone.
  await using env = await mountInbox({ view: "inbox", board: lastAskBoard(), replySeen: true });
  const { router } = env;
  await openLastAsk(router);
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([{ text: "Board budget: Use the maximum" }]),
  );
  await expectInboxZero(router);
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
  expect(document.querySelector("[data-inbox-zero]")).not.toBeNull();
  // A page of its own: no Sent to bar, and ⌥⌘O still opens the answer's thread.
  expect(page.getByText(/^Sent to/).query()).toBeNull();
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}o{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
});

it("lands on inbox zero once the last ask is answered from the composer", async () => {
  await using env = await mountInbox({ view: "inbox", board: lastAskBoard() });
  const { router } = env;
  await openLastAsk(router);
  await userEvent.click(itemEditor());
  await insertText("Hold at the maximum");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([{ text: "Board budget: Hold at the maximum" }]),
  );
  await expectInboxZero(router);
});

it("lands on inbox zero once the last ask is answered by a ⌘1–9 answer key", async () => {
  await using env = await mountInbox({
    view: "inbox",
    board: lastAskBoard(),
    inboxShortcuts: { answer: "mod+1", jumpToAsk: "" },
  });
  const { router } = env;
  await openLastAsk(router);
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([{ text: "Board budget: Use the maximum" }]),
  );
  await expectInboxZero(router);
});

it("lands on inbox zero once the last ask is parked from its card", async () => {
  await using env = await mountInbox({ view: "inbox", board: lastAskBoard() });
  const { router } = env;
  await openLastAsk(router);
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("menuitem", { name: "No wake time", exact: true }).click();
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([{ text: "Board budget: Park" }]),
  );
  await expectInboxZero(router);
});

it("lands on inbox zero once the last ask leaves the Board while it is open", async () => {
  const board = lastAskBoard();
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  await openLastAsk(router);
  board.desks[0]!.items = board.desks[0]!.items.filter((item) => item.id !== "budget");
  await refreshBoard();
  await expectInboxZero(router);
});

it("keeps an open ask whose desk reads with errors, never landing on a false inbox zero", async () => {
  const board = lastAskBoard();
  await using env = await mountInbox({ view: "inbox", board, replySeen: true });
  const { router } = env;
  await openLastAsk(router);
  const items = board.desks[0]!.items;
  // board.py skips an item whose file it can't parse and reports the file on its desk.
  Object.assign(board.desks[0]!, { items: [], errors: ["budget.md: no frontmatter block"] });
  await refreshBoard();
  await vi.waitFor(() =>
    expect(readLatestBoardSnapshot().data?.desks[0]?.errors).toEqual([
      "budget.md: no frontmatter block",
    ]),
  );
  await vi.waitFor(() => expect(page.getByRole("article", { name: "Ask" }).query()).toBeNull());
  // Unknown, not empty: the ask's route stays, pending.
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });

  // A Space switch back keeps it pending, under its route.
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("studio"));
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  // Its list says whose asks couldn't be read rather than inbox zero.
  await expect
    .element(page.getByText("Some Studio asks couldn't be read", { exact: true }))
    .toBeVisible();
  expect(document.querySelector("[data-inbox-zero]")).toBeNull();

  // The desk reads cleanly again: the ask opens where it was.
  Object.assign(board.desks[0]!, { items, errors: [] });
  await refreshBoard();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
});

// Dec 22: board.py's reminders for the bot came as errors, and a cleared inbox said asks were unread.
it("reaches inbox zero on a desk whose Board has reminders for its bot, or trouble with its jobs", async () => {
  const board = lastAskBoard();
  await using env = await mountInbox({ view: "inbox", board, replySeen: true });
  const { router } = env;
  await openLastAsk(router);
  Object.assign(board.desks[0]!, {
    items: board.desks[0]!.items.filter((item) => item.id !== "budget"),
    errors: ["runs.json: Expecting value: line 1 column 1 (char 0)"],
    warnings: ["deploy.md: status: working for 30 hours"],
  });
  await refreshBoard();
  await expectInboxZero(router);
});

it("keeps an open ask whose Board's read fails, and opens it once the read goes through", async () => {
  let failing = true;
  const studio = lastAskBoard();
  const other = { name: "Other", slug: "other", items: [], rows: [], today: [], errors: [] };
  await using env = await mountInbox({
    view: "inbox",
    replySeen: true,
    board: { built: BOARD.built, desks: [other] },
    secondBoard: () => (failing ? null : studio),
  });
  const { router } = env;
  await vi.waitFor(() => expect(readLatestBoardSnapshot().failed).toEqual([ENVIRONMENT_ID]));
  const route = { inboxItem: "studio/budget", inboxTab: "needs" } as const;
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id },
      search: route,
    }),
  );
  // Needs you's list is empty only for want of the read; the ask's route stays.
  await expect.element(page.getByText(`Answer 0 for ${DESK_THREAD.id}.`)).toBeVisible();
  failing = false;
  await refreshBoard();
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
  expect(router.state.location.search).toEqual(route);

  // Its Board dropping again while the ask is open (as a machine does), then read again, leaves
  // no plain chat as the Space's place: a switch away and back comes back on the ask.
  failing = true;
  __resetBoardDataForTests();
  await refreshBoard();
  await vi.waitFor(() => expect(page.getByRole("article", { name: "Ask" }).query()).toBeNull());
  failing = false;
  await refreshBoard();
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("studio"));
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
});

it("leaves Running's thread a plain chat once its last ask leaves the Board", async () => {
  const board = lastAskBoard();
  board.desks[0]!.items = board.desks[0]!.items.filter((item) => item.id !== "deploy");
  await using env = await mountInbox({ view: "inbox", board, replySeen: true });
  const { router } = env;
  await openLastAsk(router);
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await expectInboxZero(router);
  await tab(/^Running/).click();
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxItem: "studio/budget",
      inboxTab: "running",
    }),
  );
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
  board.desks[0]!.items = board.desks[0]!.items.filter((item) => item.id !== "budget");
  await refreshBoard();
  await vi.waitFor(() => expect(page.getByRole("article", { name: "Ask" }).query()).toBeNull());
  await expect.element(page.getByText(`Answer 0 for ${DESK_THREAD.id}.`)).toBeVisible();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
});

it("shows an ask without answer buttons cleanly and takes its answer from the composer", async () => {
  const venue = { id: "venue", type: "decide", ask: "Pick a venue?", when: "now", options: [] };
  const board = { ...BOARD, desks: [{ ...BOARD.desks[0]!, items: [venue] }] };
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  await mainRow(/Pick a venue\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/venue" }),
  );
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("Type your answer below.", { exact: false })).toBeVisible();
  expect(card.getByRole("group", { name: "Answers" }).query()).toBeNull();
  await userEvent.click(itemEditor());
  await insertText("The park");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([
      { threadId: DESK_THREAD.id, text: "Board venue: The park" },
    ]),
  );
  // Answered, the last ask leaves for its emptied list; opened again from Running, it says where
  // the answer went instead of asking for one.
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await tab(/^Running/).click();
  await mainRow(/Pick a venue\?/).click();
  await expect.element(card).toMatchTextContent(/The park\s*Sent .+ to/);
  expect(card.getByText("Type your answer below.", { exact: false }).query()).toBeNull();
});

it("unfolds the thread's conversation above the card with ⌘G and folds it again", async () => {
  await using _env = await mountInbox({ view: "inbox" });
  await mainRow(/How much budget should each request hold\?/).click();
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card).toBeVisible();
  expect(pane()).not.toBeNull();
  const toggle = page.getByRole("button", { name: /Show full conversation/ });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle.element().getAttribute("aria-keyshortcuts")).toMatch(/^(Meta|Control)\+G$/);

  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await vi.waitFor(() => expect(pane()).toBeNull());
  await expect.element(page.getByText(`Answer 0 for ${DESK_THREAD.id}.`)).toBeVisible();
  // The card is the conversation's last entry.
  const timeline = document.querySelector(".messages-timeline-scroll");
  expect(timeline?.querySelector("[data-fork-inbox-card]")).not.toBeNull();
  await expect
    .element(page.getByRole("button", { name: /Hide conversation/ }))
    .toHaveAttribute("aria-expanded", "true");
  // The sidebar stays on the ask's place.
  await expect.element(tab(/^Needs you/)).toHaveAttribute("aria-current", "page");

  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await vi.waitFor(() => expect(pane()).not.toBeNull());
});

it("lets Tab reveal an unfolded ask's answer below the fold, not hold the ask at its start", async () => {
  await using _env = await mountInbox({ view: "inbox", board: boardWithAsks(1, 80) });
  await mainRow(/Ask number 1\?/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card).toBeVisible();
  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  const timeline = () => document.querySelector<HTMLElement>(".messages-timeline-scroll")!;
  await vi.waitFor(() => expect(timeline().querySelector("[data-fork-inbox-card]")).not.toBeNull());
  const cardTop = () =>
    card.element().getBoundingClientRect().top - timeline().getBoundingClientRect().top;
  await vi.waitFor(() => expect(Math.abs(cardTop())).toBeLessThan(40));
  const answer = card.getByRole("button", { name: /^Yes/ });
  const inView = () => {
    const button = answer.element().getBoundingClientRect();
    const view = timeline().getBoundingClientRect();
    return button.top >= view.top && button.bottom <= view.bottom;
  };
  expect(inView()).toBe(false);

  // From the ask's toolbar, by keyboard alone.
  (page.getByRole("button", { name: "More", exact: true }).element() as HTMLElement).focus();
  for (let tabs = 0; tabs < 40 && document.activeElement !== answer.element(); tabs += 1) {
    await userEvent.keyboard("{Tab}");
  }
  await expect.element(answer).toHaveFocus();
  await vi.waitFor(() => expect(inView()).toBe(true));
  await expect.element(card.getByText("Line 80 of the details.")).toBeInTheDocument();
  expect(inView()).toBe(true);
});

it("closes Find in thread on Escape and stays on the ask", async () => {
  await using env = await mountInbox({ view: "inbox", threadFind: true });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await page.getByRole("button", { name: /Show full conversation/ }).click();
  await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(document.activeElement?.closest("[data-thread-find-bar]")).not.toBeNull(),
  );
  // From Find's own Close button, not only its search box.
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement?.closest("[data-thread-find-bar]")).not.toBeNull();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.querySelector("[data-thread-find-bar]")).toBeNull());
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});

it("opens asks with a bound Open Ask 1–9 from the composer, steps with ⌘⇧] and ↑/↓, and Escape returns to the list", async () => {
  await using env = await mountInbox({ view: "inbox", inboxShortcuts: { jumpToAsk: "mod+1" } });
  const { router } = env;
  // ↑/↓ move through the main list and Enter opens.
  const firstRow = mainRow(/How much budget/);
  await expect.element(firstRow).toBeVisible();
  firstRow.element().focus();
  await userEvent.keyboard("{ArrowDown}");
  expect(document.activeElement?.textContent).toMatch(/Send the launch note\?/);
  await userEvent.keyboard("{ArrowUp}{Enter}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );

  // ⌘⇧] and ⌘⇧[ step through the Inbox instead of the thread list.
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}]{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}[[{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );

  // Escape from the composer goes back to the main list with the ask's row focused, without
  // stopping the thread.
  const editor = page.getByRole("textbox", {
    name: `Message Thread ${DESK_THREAD.id}`,
    exact: true,
  });
  await userEvent.click(editor);
  await insertText("half typed");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await vi.waitFor(() =>
    expect((document.activeElement as HTMLElement | null)?.dataset.inboxKey).toBe("studio/budget"),
  );
  expect(dispatchedCommands().map((command) => command.type)).not.toContain("run.interrupt");
  expect(messageDispatches()).toEqual([]);

  // ⌘2 opens the compact list's second ask even while typing, and answers nothing.
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  // Past the last ask, ⌘3 opens nothing, not the reply the compact list shows after the asks.
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{ControlOrMeta>}3{/ControlOrMeta}");
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await act(() => router.history.back());
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  expect(messageDispatches()).toEqual([]);

  // ⌘⇧\ leaves the Inbox and shows the thread as a plain chat.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await vi.waitFor(() => expect(router.state.location.search).not.toHaveProperty("inboxItem"));
});

const itemEditor = () => page.getByRole("textbox", { name: /^Message/ });

it("types a bare letter bound to thread.next in an ask's composer instead of stepping", async () => {
  await using env = await mountInbox({
    view: "inbox",
    keybindings: [{ key: "j", command: "thread.next" }],
  });
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await userEvent.click(itemEditor());
  await userEvent.keyboard("j");
  await expect.element(itemEditor()).toHaveTextContent("j");
  expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});

it("steps on the app's modified thread.next key from the composer with Inbox Next on a bare letter", async () => {
  await using env = await mountInbox({ view: "inbox", inboxShortcuts: { next: "n" } });
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}]{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
});
const sentBoardAnswers = () =>
  messageDispatches().filter((command) => "text" in command && command.text.startsWith("Board "));

it.each([
  { back: undefined, backToList: true },
  { back: "mod+shift+b", backToList: false },
])(
  "never stops an ask's running thread on Escape from its composer (Back $back)",
  async ({ back, backToList }) => {
    await using env = await mountInbox({
      view: "inbox",
      deskRunning: true,
      ...(back === undefined ? {} : { inboxShortcuts: { back } }),
    });
    await mainRow(/How much budget/).click();
    await vi.waitFor(() =>
      expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
    );
    await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
    await userEvent.click(itemEditor());
    await userEvent.keyboard("{Escape}");
    if (backToList) {
      await vi.waitFor(() => expect(env.router.state.location.pathname).toBe("/inbox"));
    }
    const types = dispatchedCommands().map((command) => command.type);
    expect(types).not.toContain("run.interrupt");
    expect(types).not.toContain("thread.stop");
  },
);

it("stops a working item's answer buttons and keys, and sends what's typed on it", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await tab(/^Running/).click();
  await mainRow(/Deploy the fix\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/deploy" }),
  );
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("The bot is working on your answer.")).toBeVisible();
  expect(card.getByRole("button", { name: /^Ship/ }).query()).toBeNull();

  await vi.waitFor(() =>
    expect(answerBanner()?.textContent).toMatch(/^Following up on: Deploy the fix\?/),
  );
  await userEvent.click(itemEditor());
  await insertText("Wait for the tests");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([{ text: "Board deploy: Wait for the tests" }]),
  );
  await expect.element(card).toMatchTextContent(/Wait for the tests\s*Sent .+ to/);
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/deploy" });
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("1");
  expect(page.getByRole("button", { name: "Snooze", exact: true }).query()).toBeNull();
  expect(messageDispatches()).toHaveLength(1);
});

// Dec 22: a change request answered the ask, and the question typed after it wouldn't go out.
it("sends a follow-up on an answered ask, keeps the ask open with both shown, and brings it back once its bot hands it back", async () => {
  const board = structuredClone(BOARD);
  const ask: { status?: string } = board.desks[0]!.items[0]!;
  await using env = await mountInbox({ view: "inbox", board, deskRunning: true });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  const submit = page.getByRole("button", { name: /^(Queue|Steer|Submit) message$/ });
  const type = async (text: string) => {
    await userEvent.click(itemEditor());
    await insertText(text);
  };
  const shown = () =>
    [...card.element().querySelectorAll("[data-board-sent-answer]")].map((entry) =>
      entry.textContent?.replace(/Sent .*/, "").trim(),
    );
  await mainRow(/How much budget/).click();
  await type("Use dashes in the drafts");
  await expect.element(submit).toHaveAccessibleName("Queue message");
  await submit.click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );

  await tab(/^Running/).click();
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(answerBanner()?.textContent).toMatch(/^Following up on: How much budget/),
  );
  expect(shown()).toEqual(["Use dashes in the drafts"]);
  await type("Which drafts did you change?");
  // It steers the running turn as a plain message does, where the answer waited for it.
  await expect.element(submit).toHaveAccessibleName("Steer message");
  await submit.click();
  await vi.waitFor(() =>
    expect(shown()).toEqual(["Use dashes in the drafts", "Which drafts did you change?"]),
  );
  await expect.element(itemEditor()).toHaveTextContent("");
  expect(answerBanner()?.textContent).toMatch(/^Following up on: How much budget/);
  expect(
    dispatchedCommands().flatMap((command) =>
      command.type === "message.dispatch" ? [[command.text, command.dispatchMode?.type]] : [],
    ),
  ).toEqual([
    ["Board budget: Use dashes in the drafts", "queue_after_active"],
    ["Board budget: Which drafts did you change?", "start_immediately"],
  ]);
  expect(router.state.location.search).toEqual({
    inboxItem: "studio/budget",
    inboxTab: "running",
  });
  expect(card.getByRole("group", { name: "Answers" }).query()).toBeNull();
  expect(page.getByRole("button", { name: "Snooze", exact: true }).query()).toBeNull();

  // Its bot redoes the draft and leaves the ask's words as they were.
  await tab(/^Needs you/).click();
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));
  ask.status = "working";
  await refreshBoard();
  await vi.waitFor(() => expect(readBoardSentAnswers()["studio/budget"]?.seenWorking).toBe(true));
  delete ask.status;
  await refreshBoard();
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
  await vi.waitFor(() => expect(unreadRows()).toContain("studio/budget"));
  await mainRow(/How much budget/).click();
  await expect.element(card.getByRole("group", { name: "Answers" })).toBeInTheDocument();
  // Of the two sent, the note previews the last.
  await expect
    .element(returnedNote())
    .toMatchTextContent(
      /^Bot worked on it after you answered .*\d.*: "Which drafts did you change\?"$/,
    );
  await tab(/^Needs you/).click();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toContain("studio/budget"));
  expect(unreadRows()).not.toContain("studio/budget");
});

it("opens an Running ask over its thread unfolded, with its answer and the bot's status in place of answers, stepping in the list's order", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  const position = () => document.querySelector("[data-inbox-ask-position]")?.textContent;
  const open = (key: string) =>
    vi.waitFor(() =>
      expect(router.state.location.search).toEqual({ inboxItem: key, inboxTab: "running" }),
    );
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(acting())).toEqual(["studio/budget", "studio/deploy"]));

  await mainRow(/How much budget/).click();
  await open("studio/budget");
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
  // Its conversation unfolds above it, to show what the bot does with the answer.
  await vi.waitFor(() => expect(pane()).toBeNull());
  await expect.element(page.getByText(`Answer 0 for ${DESK_THREAD.id}.`)).toBeVisible();
  const toggle = page.getByRole("button", { name: /(Hide|Show full) conversation/ });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
  // What went out and the bot's status stand in for its answers, which take nothing more.
  await expect.element(card).toMatchTextContent(/Use the maximum\s*Sent .+ to/);
  await expect.element(card.getByText("The bot is working on your answer.")).toBeVisible();
  expect(card.getByRole("group", { name: "Answers" }).query()).toBeNull();
  expect(page.getByRole("button", { name: "Snooze", exact: true }).query()).toBeNull();
  await vi.waitFor(() => expect(position()).toBe("1 of 2"));
  // Folding it stays the user's choice.
  await toggle.click();
  await vi.waitFor(() => expect(pane()).not.toBeNull());

  // ↓ and the step keys go through Running in its list's order, each one unfolded.
  await page.getByRole("button", { name: "Next ask", exact: true }).click();
  await open("studio/deploy");
  await vi.waitFor(() => expect(pane()).toBeNull());
  await vi.waitFor(() => expect(position()).toBe("2 of 2"));
  await expect.element(page.getByRole("button", { name: "Next ask", exact: true })).toBeDisabled();
  await expect.element(card.getByText("The bot is working on your answer.")).toBeVisible();
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}[[{/Shift}{/ControlOrMeta}");
  await open("studio/budget");
  await vi.waitFor(() => expect(position()).toBe("1 of 2"));
  expect(messageDispatches()).toHaveLength(1);
});

it("opens each unfolded Running ask over the same thread at its start, not where the last was scrolled", async () => {
  const details = Array.from({ length: 80 }, (_, line) => `Line ${line + 1} of the details.`);
  const desk = BOARD.desks[0]!;
  await using env = await mountInbox({
    view: "inbox",
    board: {
      ...BOARD,
      desks: [
        {
          ...desk,
          items: desk.items.map((item) =>
            item.id === "budget" || item.id === "deploy"
              ? { ...item, details: details.join("\n\n") }
              : item,
          ),
        },
      ],
    },
  });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  const scroller = () => {
    let node = card.element().parentElement;
    while (node !== null && node.scrollHeight <= node.clientHeight) node = node.parentElement;
    return node!;
  };
  const cardTop = () =>
    card.element().getBoundingClientRect().top - scroller().getBoundingClientRect().top;
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  await tab(/^Running/).click();
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxItem: "studio/budget",
      inboxTab: "running",
    }),
  );
  await expect.element(card.getByText("Line 80 of the details.")).toBeInTheDocument();
  await vi.waitFor(() => expect(Math.abs(cardTop())).toBeLessThan(40));
  const scrollBy = (top: number) => {
    scroller().dispatchEvent(new WheelEvent("wheel", { deltaY: top, bubbles: true }));
    scroller().scrollTop += top;
  };
  scrollBy(scroller().scrollHeight);
  await vi.waitFor(() => expect(cardTop()).toBeLessThan(-200));

  await page.getByRole("button", { name: "Next ask", exact: true }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/deploy" }),
  );
  await expect.element(card.getByText("Deploy the fix?")).toBeVisible();
  await vi.waitFor(() => expect(Math.abs(cardTop())).toBeLessThan(40));

  // A Space switch back keeps where it was left.
  scrollBy(600);
  await vi.waitFor(() => expect(cardTop()).toBeLessThan(-400));
  const left = cardTop();
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/deploy" }),
  );
  await expect.element(card.getByText("Deploy the fix?")).toBeInTheDocument();
  await vi.waitFor(() => expect(Math.abs(cardTop() - left)).toBeLessThan(2));
});

it("opens an Running ask with no thread as its card alone in the Inbox, with no answer controls", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  routeToNewThread("studio/deploy");
  await tab(/^Running/).click();
  await mainRow(/Deploy the fix\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxItem: "studio/deploy",
      inboxTab: "running",
    }),
  );
  expect(router.state.location.pathname).toBe("/inbox");
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("The bot is working on your answer.")).toBeVisible();
  expect(page.getByRole("textbox", { name: "Reply" }).query()).toBeNull();
  expect(card.getByRole("group", { name: "Answers" }).query()).toBeNull();
  await vi.waitFor(() =>
    expect(document.querySelector("[data-inbox-ask-position]")?.textContent).toBe("1 of 1"),
  );
  // No conversation shows beside the card, so ⌘F searches the list (r1 #16).
  await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
  await expect.element(page.getByRole("searchbox", { name: "Search the list" })).toHaveFocus();
});

it("opens an ask whose answers start a new thread as its card in the Inbox, never the Board", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  localStorage.setItem(
    "t3code:fork:board-answer-routes",
    JSON.stringify({
      "studio/copy": {
        destination: {
          kind: "new",
          environmentId: ENVIRONMENT_ID,
          projectId: PROJECT_ID,
          projectTitle: "render",
        },
        forThread: null,
      },
    }),
  );
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({ inboxItem: "studio/copy" }),
  );
  expect(router.state.location.pathname).toBe("/inbox");
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("The draft is ready.")).toBeVisible();
  await vi.waitFor(() =>
    expect(dockedReply()?.textContent).toMatch(/Answers go to\s*a new thread in render/),
  );
  // The sidebar shows its place, as for an ask over its thread.
  await expect.element(tab(/^Needs you/)).toHaveAttribute("aria-current", "page");
  // Escape goes back to the list, on its row.
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.search).toEqual({}));
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/copy"));

  // Its answer keys press its answers. Held here: this harness never finishes a new thread's
  // first turn, and a send left going out would hold the ask for later tests.
  await mainRow(/Send the launch note\?/).click();
  await expect.element(card.getByText("The draft is ready.")).toBeVisible();
  const pressed: Array<string | null | undefined> = [];
  const hold = (event: MouseEvent) => {
    const option = (event.target as Element).closest("[data-board-option]");
    pressed.push(option?.getAttribute("data-board-option"));
    event.stopPropagation();
  };
  const article = card.element() as HTMLElement;
  article.addEventListener("click", hold, { capture: true });
  try {
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("2");
    await vi.waitFor(() => expect(pressed).toEqual(["2"]));
  } finally {
    article.removeEventListener("click", hold, { capture: true });
  }
  expect(sentBoardAnswers()).toEqual([]);
  expect(router.state.location.pathname).not.toBe("/board");
});

/** Under a card alone, where an ask over its thread has the composer. */
const dockedReply = () =>
  document.querySelector<HTMLElement>('textarea[aria-label="Reply"]')?.closest("form");

/** Routes the ask's answers to a new thread in render, as Change would on this Mac. */
const routeToNewThread = (...keys: ReadonlyArray<string>) =>
  localStorage.setItem(
    "t3code:fork:board-answer-routes",
    JSON.stringify(
      Object.fromEntries(
        keys.map((key) => [
          key,
          {
            destination: {
              kind: "new",
              environmentId: ENVIRONMENT_ID,
              projectId: PROJECT_ID,
              projectTitle: "render",
            },
            forThread: null,
          },
        ]),
      ),
    ),
  );

it("keeps the ask in view and Send's focus while a long new-thread reply goes out and fails", async () => {
  onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
  await using _env = await mountInbox({ view: "inbox" });
  const gone = Deferred.makeUnsafe<void>();
  let launches = 0;
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, () => {
    launches += 1;
    return Deferred.await(gone).pipe(Effect.andThen(Effect.die("gone")));
  });
  routeToNewThread("studio/copy");
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() => expect(dockedReply()).not.toBeNull());
  const text = Array.from({ length: 60 }, (_, line) => `Point ${line + 1}`).join("\n");
  await page.getByRole("textbox", { name: "Reply" }).fill(text);
  const dock = () => dockedReply() ?? null;
  const typed = await settledBox(dock);
  const send = dock()!.querySelector<HTMLElement>('button[type="submit"]')!;
  send.focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(dock()?.textContent).toMatch(/Sending "Point 1/));
  expect((await settledBox(dock))!.height).toBe(typed!.height);
  // Pressed again while it goes out, it sends nothing.
  await userEvent.keyboard("{Enter}");
  Deferred.doneUnsafe(gone, Effect.void);
  await vi.waitFor(() => expect(dock()?.textContent).not.toMatch(/Sending/));
  expect(document.activeElement).toBe(send);
  await expect.element(page.getByRole("textbox", { name: "Reply" })).toHaveValue(text);
  expect(launches).toBe(1);
});

/** BOARD with its desk named after the render project, so Change offers a new thread there. */
const RENDER_DESK_BOARD = { ...BOARD, desks: [{ ...BOARD.desks[0]!, name: "render" }] };

/** Picks where the open ask's answers go. */
const changeDestination = async (name: RegExp) => {
  await page.getByRole("button", { name: "Change where answers go" }).first().click();
  await page.getByRole("menuitemradio", { name }).first().click();
};

it.each(["full", "split"] as const)(
  "carries a typed reply through Change: a new thread and back, then another thread (%s)",
  async (layout) => {
    onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
    await using _env = await mountInbox({ view: "inbox", layout, board: RENDER_DESK_BOARD });
    const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
    useComposerDraftStore.getState().setPrompt(deskRef, "my own note");
    await mainRow(/Send the launch note\?/).click();
    await userEvent.click(itemEditor());
    await insertText("Wait for the numbers");

    await changeDestination(/^New thread in render/);
    const reply = page.getByRole("textbox", { name: "Reply" });
    await expect.element(reply).toHaveValue("Wait for the numbers");
    await reply.fill("Wait for the numbers, then send");
    // Escape lands in the card, inside its scroller, so Page Down reads on.
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(document.activeElement?.matches("article[data-fork-inbox-card]")).toBe(true),
    );

    // Back over its thread: once, with what was added, and never in the thread's own draft.
    for (const { id } of [DESK_THREAD, OTHER_THREAD]) {
      await changeDestination(new RegExp(`Thread ${id}`));
      await vi.waitFor(() =>
        expect(page.getByRole("article", { name: "Ask" }).element().textContent).toContain(
          `Thread ${id}`,
        ),
      );
      await vi.waitFor(() =>
        expect(itemEditor().element().textContent).toBe("Wait for the numbers, then send"),
      );
      expect(localStorage.getItem("t3code:fork:board-reply:studio/copy")).toBeOneOf([null, "null"]);
    }
    expect(readComposerDraftPrompt(deskRef)).toBe("my own note");
    expect(sentBoardAnswers()).toEqual([]);
  },
);

const imageFile = (name: string) => new File([PNG], name, { type: "image/png" });

/** Pastes files and text into a field; true when the field is left to type the text itself. */
function paste(field: ReturnType<typeof page.getByRole>, files: ReadonlyArray<File>, text = "") {
  const clipboardData = new DataTransfer();
  for (const file of files) clipboardData.items.add(file);
  if (text !== "") clipboardData.setData("text/plain", text);
  return field
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
}

/** What an ask's reply field is attaching, by name. */
const attachedNames = () =>
  [
    ...document.querySelectorAll('[data-board-reply-attachments] button[aria-label^="Remove "]'),
  ].map((button) => button.getAttribute("aria-label")!.replace("Remove ", ""));

it("carries a typed reply's attachments through Change: to a new thread, back, and over another", async () => {
  onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
  await using _env = await mountInbox({ view: "inbox", board: RENDER_DESK_BOARD });
  await mainRow(/Send the launch note\?/).click();
  await userEvent.click(itemEditor());
  await insertText("Use ");
  const draftOver = (threadId: ThreadId) =>
    queuedRunEditDraftId({ environmentId: ENVIRONMENT_ID, threadId }, "inbox:studio/copy");
  const promptOver = (threadId: ThreadId) => readComposerDraftPrompt(draftOver(threadId));
  const heldOver = (threadId: ThreadId) => {
    const draft = useComposerDraftStore.getState().getComposerDraft(draftOver(threadId));
    return [...(draft?.images ?? []), ...(draft?.files ?? [])].map(({ name }) => name);
  };
  for (const file of [
    imageFile("shot.png"),
    new File(["Notes"], "notes.md", { type: "text/markdown" }),
  ]) {
    paste(itemEditor(), [file]);
    await vi.waitFor(() => expect(promptOver(DESK_THREAD.id)).toContain(`[${file.name}](`));
  }
  await insertText("for the header");
  await vi.waitFor(() => expect(promptOver(DESK_THREAD.id)).toMatch(/for the header$/));
  const typed = promptOver(DESK_THREAD.id);
  const reply = page.getByRole("textbox", { name: "Reply" });
  const toNewThread = async () => {
    await changeDestination(/^New thread in render/);
    await vi.waitFor(() =>
      expect((reply.element() as HTMLTextAreaElement).value).toMatch(
        /^Use shot\.png\s+notes\.md\s+for the header$/,
      ),
    );
    await vi.waitFor(() => expect(attachedNames()).toEqual(["shot.png", "notes.md"]));
    expect(heldOver(DESK_THREAD.id)).toEqual([]);
  };

  await toNewThread();
  await changeDestination(new RegExp(`Thread ${DESK_THREAD.id}`));
  await vi.waitFor(() => expect(promptOver(DESK_THREAD.id)).toBe(typed));
  expect(heldOver(DESK_THREAD.id)).toEqual(["shot.png", "notes.md"]);

  // Attached in the field too, and named in another order: each comes over once.
  await toNewThread();
  await reply.fill("Read notes.md, then shot.png:\n```\ncat notes.md\n```");
  // Another version of the notes, which only its bytes tell apart.
  paste(reply, [imageFile("late.png"), new File(["Nodes"], "notes.md", { type: "text/markdown" })]);
  await vi.waitFor(() => expect(attachedNames()).toHaveLength(4));
  await changeDestination(new RegExp(`Thread ${OTHER_THREAD.id}`));
  await expect.element(page.getByRole("img", { name: "late.png" }).first()).toBeVisible();
  await vi.waitFor(() =>
    expect(promptOver(OTHER_THREAD.id)).toMatch(
      /Read \[notes\.md\]\([^)]+\), then !\[shot\.png\]\([^)]+\):\n```\ncat notes\.md\n```$/,
    ),
  );
  // Typing on keeps them all: a composer drops a file its text doesn't name.
  await userEvent.click(itemEditor());
  await insertText("please");
  await vi.waitFor(() => expect(promptOver(OTHER_THREAD.id)).toContain("please"));
  await vi.waitFor(() =>
    expect(heldOver(OTHER_THREAD.id)).toEqual(["shot.png", "late.png", "notes.md", "notes.md"]),
  );
  expect(page.getByText(/takes only text/).query()).toBeNull();
});

it("keeps a typed reply in its field in Split as the Board changes, for an ask whose thread is hidden", async () => {
  onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
  const board = structuredClone(BOARD);
  const items: Array<{ id: string; ask: string; thread?: string }> = board.desks[0]!.items;
  items.find(({ id }) => id === "copy")!.thread = `t3-thread://v2/${ENVIRONMENT_ID}/quiet`;
  await using _env = await mountInbox({
    view: "inbox",
    layout: "split",
    board,
    // Hidden as a delegated thread whose parent isn't here, while tagged threads are hidden.
    settings: { hideTaggedThreads: true, hiddenThreadTags: ["quiet"] },
    threads: [
      {
        ...threadWithHistory("quiet", 1),
        delegatedFrom: {
          environmentId: ENVIRONMENT_ID,
          threadId: ThreadId.make("elsewhere"),
          title: "Elsewhere",
        },
      },
    ],
  });
  await mainRow(/Send the launch note\?/).click();
  const reply = page.getByRole("textbox", { name: "Reply" });
  await reply.fill("Hold it until");
  items.find(({ id }) => id === "budget")!.ask = "How much should each request hold?";
  await refreshBoard();
  await expect.element(mainRow(/How much should each request hold\?/)).toBeVisible();
  await expect.element(reply).toHaveValue("Hold it until");
  // Nor does opening it again put it where it can't be seen.
  await mainRow(/Send the launch note\?/).click();
  await expect.element(reply).toHaveValue("Hold it until");
});

it.each(["full", "split"] as const)(
  "keeps a typed reply with an ask its bot moves, however it opens again (%s)",
  async (layout) => {
    onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
    const board = structuredClone(BOARD);
    const item: { id: string; thread?: string } = board.desks[0]!.items.find(
      (entry) => entry.id === "copy",
    )!;
    const moveTo = async (thread: { id: string }) => {
      item.thread = `t3-thread://v2/${ENVIRONMENT_ID}/${thread.id}`;
      await refreshBoard();
    };
    const row = mainRow(/Send the launch note\?/);
    const composerHolds = () => expect.element(itemEditor()).toMatchTextContent("Send it Friday");
    const older = { ...threadWithHistory("older", 1), olderSettled: true as const };
    await using env = await mountInbox({ view: "inbox", layout, board, threads: [older] });
    const toList = () => act(() => env.router.navigate({ to: "/inbox", search: {} }));

    // Typed on its card alone, then given a thread.
    routeToNewThread("studio/copy");
    await row.click();
    await page.getByRole("textbox", { name: "Reply" }).fill("Send it Friday");
    await toList();
    await moveTo(DESK_THREAD);
    await row.click();
    await composerHolds();
    // Moved while open.
    await moveTo(OTHER_THREAD);
    await page.getByRole("button", { name: "Open it there" }).first().click();
    await vi.waitFor(() =>
      expect(page.getByRole("button", { name: "Open it there" }).query()).toBeNull(),
    );
    await composerHolds();
    // Moved while closed, then opened by its address.
    await toList();
    await moveTo(DESK_THREAD);
    await act(() => env.router.navigate({ to: "/inbox", search: { inboxItem: "studio/copy" } }));
    await composerHolds();
    // Moved to a thread settled long ago, which loads only once open.
    await toList();
    await moveTo(older);
    await row.click();
    await composerHolds();
  },
);

it("shows a new-thread ask's card only in the Space whose Inbox lists it", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  routeToNewThread("studio/copy");
  await mainRow(/Send the launch note\?/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("The draft is ready.")).toBeVisible();

  // Elsewhere, with no thread to return to, keeps the route but lists no such ask: its own list.
  localStorage.removeItem("t3code:fork:space-last-threads");
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(card.query()).toBeNull());
  expect(router.state.location.search).toEqual({ inboxItem: "studio/copy" });
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
  expect(card.query()).toBeNull();
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("1");
  expect(sentBoardAnswers()).toEqual([]);
});

it("opens a new-thread ask's own answer by key once answered, not a later answer's", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  routeToNewThread("studio/copy");
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  const item = (id: string) =>
    readLatestBoardSnapshot().data!.desks[0]!.items.find((entry) => entry.id === id)!;
  const answered = (id: string, threadId: string, sentAt: string) =>
    rememberBoardSentAnswer(`studio/${id}`, {
      answer: "Yes",
      ...boardSentAsk(item(id)),
      sentAt,
      environmentId: ENVIRONMENT_ID,
      threadId,
    });
  answered("copy", OTHER_THREAD.id, "2026-12-18T18:00:00.000Z");
  answered("budget", DESK_THREAD.id, "2026-12-18T19:00:00.000Z");

  // Answered, it opens over the thread its answer went to, though its answers start new ones.
  await tab(/^Running/).click();
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`);
  await expect
    .element(page.getByRole("article", { name: "Ask" }))
    .toMatchTextContent(/Yes\s*Sent .+ to/);
  expect(document.querySelector("[data-fork-inbox-sent]")).toBeNull();
  // Its follow-ups go there too.
  await userEvent.click(itemEditor());
  await insertText("How long will it take?");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([
      { threadId: OTHER_THREAD.id, text: "Board copy: How long will it take?" },
    ]),
  );
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}o{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`);
});

it("warns that an ask isn't ready on its card, over its thread and as a new-thread card", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await tab(/^Snoozed/).click();
  await mainRow(/Pay the invoice/).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByRole("note")).toMatchTextContent("Not ready: Waiting on finance");

  routeToNewThread("studio/invoice");
  await act(() =>
    router.navigate({
      to: "/inbox",
      search: { inboxItem: "studio/invoice", inboxTab: "snoozed" },
    }),
  );
  await vi.waitFor(() => expect(dockedReply()?.textContent).toMatch(/a new thread in render/));
  await expect.element(card.getByRole("note")).toMatchTextContent("Not ready: Waiting on finance");
});

it("brings back a new-thread ask's card on its tab after the switch to Threads and back", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  localStorage.setItem(
    "t3code:fork:board-answer-routes",
    JSON.stringify({
      "studio/offsite": {
        destination: {
          kind: "new",
          environmentId: ENVIRONMENT_ID,
          projectId: PROJECT_ID,
          projectTitle: "render",
        },
        forThread: null,
      },
    }),
  );
  await tab(/^Snoozed/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxTab: "snoozed" }),
  );
  await mainRow(/Plan the offsite/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxItem: "studio/offsite",
      inboxTab: "snoozed",
    }),
  );
  expect(router.state.location.pathname).toBe("/inbox");

  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: OTHER_THREAD.id },
    }),
  );
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxItem: "studio/offsite",
      inboxTab: "snoozed",
    }),
  );
  expect(router.state.location.pathname).toBe("/inbox");
});

it("drops the item view once a Space switch leaves the Inbox that lists it", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  useComposerDraftStore
    .getState()
    .setPrompt({ environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id }, "");
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() => expect(pane()).not.toBeNull());

  // A Space with no thread to return to keeps the route, and shows the thread as a plain chat.
  localStorage.removeItem("t3code:fork:space-last-threads");
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(pane()).toBeNull());
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" });
  await userEvent.click(itemEditor());
  await insertText("hello thread");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([{ threadId: DESK_THREAD.id, text: "hello thread" }]),
  );
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("2");
  expect(sentBoardAnswers()).toEqual([]);
});

it("gives a chat back its thread keys once the ask open over it leaves the Board", async () => {
  const board = structuredClone(BOARD);
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() => expect(pane()).not.toBeNull());
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);

  // The desk closes it: the card goes, and the chat under it is a plain chat again.
  board.desks[0]!.items = board.desks[0]!.items.filter((item) => item.id !== "copy");
  await refreshBoard();
  await vi.waitFor(() => expect(pane()).toBeNull());
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" });
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}]]{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  expect(router.state.location.pathname).not.toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
});

it("claims Escape in the item view even while sidebar search hides the list", async () => {
  await using _env = await mountInbox({ view: "inbox" });
  await mainRow(/How much budget/).click();
  const toggle = page.getByRole("button", { name: /Show full conversation/ });
  await expect.element(toggle).toBeVisible();
  await userEvent.click(page.getByRole("combobox", { name: "Search threads" }));
  await insertText("zzz");
  await vi.waitFor(() => expect(sections().query()).toBeNull());
  let prevented: boolean | null = null;
  const listen = (event: KeyboardEvent) => {
    if (event.key === "Escape") prevented = event.defaultPrevented;
  };
  window.addEventListener("keydown", listen);
  try {
    toggle.element().focus();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(prevented).toBe(true));
  } finally {
    window.removeEventListener("keydown", listen);
  }
  expect(dispatchedCommands().map((command) => command.type)).not.toContain("run.interrupt");
});

it("sends one answer per item while the first is still going out", async () => {
  await using env = await mountInbox({
    view: "inbox",
    holdCommand: (command) => command.type === "message.dispatch",
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await userEvent.click(itemEditor());
  await insertText("Typed answer");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));

  // The button and a second Enter both wait on the first answer.
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await userEvent.click(itemEditor());
  await insertText("Second try");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("This answer is still sending.").first()).toBeVisible();
  expect(messageDispatches()).toHaveLength(1);
  // Settled, so the held send doesn't keep the item sending in later tests.
  await rejectPendingCommand("Released by the test.");
});

it("puts a failed answer back in its own ask's draft, never in the ask opened meanwhile", async () => {
  await using env = await mountInbox({
    view: "inbox",
    holdCommand: (command) => "text" in command && command.text.startsWith("Board budget"),
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await userEvent.click(itemEditor());
  await insertText("Deny budget");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));

  // Another ask on the same desk thread, answered while the first is still going out.
  await page.getByRole("button", { name: "Next ask", exact: true }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await userEvent.click(itemEditor());
  await insertText("Launch approved");
  await rejectPendingCommand("The desk is gone.");
  await expect.element(page.getByText(/The desk is gone/).first()).toBeVisible();
  await expect.element(itemEditor()).toHaveTextContent("Launch approved");
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  expect(readComposerDraftPrompt(queuedRunEditDraftId(deskRef, "inbox:studio/budget"))).toBe(
    "Deny budget",
  );
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches().map((command) => "text" in command && command.text)).toEqual([
      "Board budget: Deny budget",
      "Board copy: Launch approved",
    ]),
  );
});

it("keeps a new-thread reply typed after reopening its ask while the first one went out", async () => {
  const draftKey = "t3code:fork:board-reply:studio/copy";
  onTestFinished(() => localStorage.removeItem(draftKey));
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  // The new thread's launch, held until the test lets it succeed.
  let launch = () => {};
  const held = new Promise<void>((resolve) => (launch = resolve));
  const launches: string[] = [];
  using _launch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      launches.push(input.initialMessage?.text ?? "");
      const threadId = input.threadId ?? ThreadId.make("launched");
      return Effect.promise(() => held).pipe(
        Effect.as({
          threadId,
          projection: projectionOf({ id: threadId, title: input.title, runs: [], items: [] }),
          resumed: false,
        }),
      );
    },
  );
  routeToNewThread("studio/copy");
  const open = (key: string) =>
    vi.waitFor(() => expect(router.state.location.search).toMatchObject({ inboxItem: key }));
  const reply = () => page.getByRole("textbox", { name: "Reply" });
  await mainRow(/Send the launch note\?/).click();
  await open("studio/copy");
  await reply().fill("First reply");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toEqual(["Board copy: First reply"]));

  // Away and back while it goes out: a fresh card, whose reply takes new text.
  await openFromList(router, /How much budget/);
  await open("studio/budget");
  await openFromList(router, /Send the launch note/);
  await open("studio/copy");
  // Nor can the answer going out be routed elsewhere meanwhile.
  await changeDestination(new RegExp(`Thread ${DESK_THREAD.id}`));
  await expect.element(page.getByText("This answer is still sending.").first()).toBeVisible();
  await reply().fill("Second thoughts");
  launch();
  await vi.waitFor(() =>
    expect(
      JSON.parse(localStorage.getItem("t3code:fork:board-sent-answers") ?? "{}"),
    ).toHaveProperty(["studio/copy"]),
  );
  expect(JSON.parse(localStorage.getItem(draftKey) ?? "null")).toBe("Second thoughts");
});

/** Lets new threads start, adding each one's launch to `launches`. */
const recordLaunches = (launches: OrchestrationV2ThreadLaunchInput[]) =>
  answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input: OrchestrationV2ThreadLaunchInput) => {
    launches.push(input);
    const threadId = input.threadId ?? ThreadId.make("launched");
    return Effect.succeed({
      threadId,
      projection: projectionOf({ id: threadId, title: input.title, runs: [], items: [] }),
      resumed: false,
    });
  });

const launchTexts = (launches: ReadonlyArray<OrchestrationV2ThreadLaunchInput>) =>
  launches.map((launch) => launch.initialMessage?.text);

it("keeps a new-thread ask's unsent reply when one of its answer buttons goes out instead", async () => {
  const draftKey = "t3code:fork:board-reply:studio/copy";
  onTestFinished(() => localStorage.removeItem(draftKey));
  await using env = await mountInbox({ view: "inbox" });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = recordLaunches(launches);
  routeToNewThread("studio/copy");
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  const card = page.getByRole("article", { name: "Ask" });
  await page.getByRole("textbox", { name: "Reply" }).fill("Check first");
  await card.getByRole("button", { name: /^Hold/ }).click();
  await vi.waitFor(() => expect(launchTexts(launches)).toEqual(["Board copy: Hold"]));
  await vi.waitFor(() =>
    expect(
      JSON.parse(localStorage.getItem("t3code:fork:board-sent-answers") ?? "{}"),
    ).toHaveProperty(["studio/copy"]),
  );
  expect(JSON.parse(localStorage.getItem(draftKey) ?? "null")).toBe("Check first");
});

it("starts an ask's new thread with what its reply pasted, dropped and picked", async () => {
  const draftKey = "t3code:fork:board-reply:studio/copy";
  onTestFinished(() => localStorage.removeItem(draftKey));
  await using _env = await mountInbox({ view: "inbox" });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = recordLaunches(launches);
  routeToNewThread("studio/copy");
  await mainRow(/Send the launch note\?/).click();
  const reply = page.getByRole("textbox", { name: "Reply" });
  await reply.fill("Like this");
  paste(reply, [imageFile("shot.png")]);
  await vi.waitFor(() => expect(attachedNames()).toEqual(["shot.png"]));
  await expect.element(page.getByRole("img", { name: "shot.png" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Remove shot.png" }).click();
  // As Copy Snapshot puts it on the clipboard: the image, and its chip as text.
  expect(
    paste(reply, [imageFile("shot.png")], "![shot.png](t3-context://v1/image/image_one)"),
  ).toBe(false);
  await vi.waitFor(() => expect(attachedNames()).toEqual(["shot.png"]));
  // Text alone is the field's own to take, and nothing attaches.
  expect(paste(reply, [], "plain words")).toBe(true);

  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File(["Notes"], "notes.md", { type: "text/markdown" }));
  page
    .getByRole("article", { name: "Ask" })
    .element()
    .dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(attachedNames()).toEqual(["shot.png", "notes.md"]));
  await userEvent.upload(
    dockedReply()!.querySelector<HTMLElement>('input[type="file"]')!,
    imageFile("picked.png"),
  );
  await vi.waitFor(() => expect(attachedNames()).toHaveLength(3));

  await userEvent.click(reply);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(launches[0]!.initialMessage).toMatchObject({
    text: "Board copy: Like this",
    attachments: [
      { type: "image", id: "upload-2", name: "shot.png" },
      { type: "image", id: "upload-4", name: "picked.png" },
      { type: "file", id: "upload-3", name: "notes.md" },
    ],
  });
  await vi.waitFor(() =>
    expect(
      Object.keys(useComposerDraftStore.getState().draftsByThreadKey).filter((key) =>
        key.startsWith("fork-board-reply-"),
      ),
    ).toEqual([]),
  );
});

it("keeps a new-thread reply's image through leaving, a failed send and an answer button", async () => {
  await using env = await mountInbox({ view: "inbox" });
  routeToNewThread("studio/copy", "studio/budget");
  const reply = page.getByRole("textbox", { name: "Reply" });
  const send = () => dockedReply()!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await mainRow(/Send the launch note\?/).click();
  paste(reply, [imageFile("wrong.png")]);
  await vi.waitFor(() => expect(attachedNames()).toEqual(["wrong.png"]));
  await page.getByRole("button", { name: "Remove wrong.png" }).click();
  await vi.waitFor(() => expect(attachedNames()).toEqual([]));
  expect(send().getAttribute("aria-disabled")).toBe("true");
  paste(reply, [imageFile("shot.png")]);
  await vi.waitFor(() => expect(attachedNames()).toEqual(["shot.png"]));

  // The image is that ask's alone, and there again when it opens again.
  await openFromList(env.router, /How much budget/);
  await expect.element(reply).toBeVisible();
  expect(attachedNames()).toEqual([]);
  await openFromList(env.router, /Send the launch note/);
  await vi.waitFor(() => expect(attachedNames()).toEqual(["shot.png"]));

  // An image is an answer by itself.
  const failed: unknown[] = [];
  {
    using _launch = answerRpc(
      ORCHESTRATION_V2_WS_METHODS.launchThread,
      (input: OrchestrationV2ThreadLaunchInput) => {
        failed.push(input.initialMessage);
        return Effect.die("gone");
      },
    );
    send().click();
    await vi.waitFor(() => expect(failed).toHaveLength(1));
    expect(failed[0]).toMatchObject({
      text: "Board copy: (see attached)",
      attachments: [{ type: "image", name: "shot.png" }],
    });
    await vi.waitFor(() => expect(dockedReply()?.textContent).not.toMatch(/Sending/));
  }
  expect(attachedNames()).toEqual(["shot.png"]);

  // A button sends its own words; the image waits, as it does in an ask's composer.
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = recordLaunches(launches);
  await page.getByRole("article", { name: "Ask" }).getByRole("button", { name: /^Hold/ }).click();
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(launches[0]!.initialMessage).toMatchObject({ text: "Board copy: Hold", attachments: [] });
  const kept = useComposerDraftStore
    .getState()
    .getComposerDraft(DraftId.make("fork-board-reply-studio%2Fcopy"));
  expect(kept?.images.map(({ name }) => name)).toEqual(["shot.png"]);

  // Opened again it is over the thread that button's answer went to, with the image to follow up.
  const copy = readLatestBoardSnapshot().data!.desks[0]!.items.find(({ id }) => id === "copy")!;
  rememberBoardSentAnswer("studio/copy", {
    answer: "Hold",
    ...boardSentAsk(copy),
    sentAt: "2026-12-18T18:00:00.000Z",
    environmentId: ENVIRONMENT_ID,
    threadId: OTHER_THREAD.id,
  });
  await tab(/^Running/).click();
  await mainRow(/Send the launch note\?/).click();
  await expect.element(itemEditor()).toBeVisible();
  await expect.element(page.getByRole("img", { name: "shot.png" }).first()).toBeVisible();
});

const CARD_DRAFT = DraftId.make("fork-board-reply-studio%2Fcopy");
const cardImages = () => {
  const draft = useComposerDraftStore.getState().getComposerDraft(CARD_DRAFT);
  return {
    held: draft?.images.map(({ name }) => name) ?? [],
    saved: draft?.persistedAttachments.map(({ name }) => name) ?? [],
  };
};

it.each([
  ["rewritten", /This ask changed\. Read it again before you answer\./],
  ["replied to by its bot", /This ask changed\. Read it again before you answer\./],
  ["rerouted", /This ask's answers go somewhere else now\./],
  ["closed", /This ask is no longer on the board\./],
  ["answered", /This ask is already answered\./],
  ["taken up by its bot", /The bot is working on your answer\./],
] as const)(
  "sends no new-thread answer once its ask is %s while its image uploads",
  async (change, reason) => {
    const draftKey = "t3code:fork:board-reply:studio/copy";
    onTestFinished(() => localStorage.removeItem(draftKey));
    const board = structuredClone(BOARD);
    await using _env = await mountInbox({ view: "inbox", board });
    const launches: OrchestrationV2ThreadLaunchInput[] = [];
    using _launch = recordLaunches(launches);
    let upload: XMLHttpRequest | null = null;
    vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (this: XMLHttpRequest) {
      upload = this;
    });
    routeToNewThread("studio/copy");
    await mainRow(/Send the launch note\?/).click();
    const reply = page.getByRole("textbox", { name: "Reply" });
    await reply.fill("Launch approved");
    paste(reply, [imageFile("shot.png")]);
    await vi.waitFor(() => expect(attachedNames()).toEqual(["shot.png"]));
    await userEvent.click(reply);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(upload).not.toBeNull());

    const items: Array<{ id: string; ask: string; status?: string; thread?: string }> =
      board.desks[0]!.items;
    const at = items.findIndex(({ id }) => id === "copy");
    if (change === "answered") {
      const copy = readLatestBoardSnapshot().data!.desks[0]!.items.find(({ id }) => id === "copy")!;
      rememberBoardSentAnswer("studio/copy", {
        answer: "Hold",
        ...boardSentAsk(copy),
        sentAt: "2026-12-18T18:00:00.000Z",
        environmentId: ENVIRONMENT_ID,
        threadId: OTHER_THREAD.id,
      });
    } else {
      if (change === "rewritten") items[at]!.ask = "Send the launch note to every customer?";
      if (change === "rerouted") {
        items[at]!.thread = `t3-thread://v2/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`;
      }
      if (change === "taken up by its bot") items[at]!.status = "working";
      if (change === "closed") items.splice(at, 1);
      if (change === "replied to by its bot") {
        setTurns(board, "copy", "josh", [
          turnEntry("bot", "reply", "Send only the redacted version.", 9),
        ]);
      }
      const before = readLatestBoardSnapshot().data;
      await refreshBoard();
      await vi.waitFor(() => expect(readLatestBoardSnapshot().data).not.toBe(before));
    }
    upload!.dispatchEvent(new ProgressEvent("load"));
    await expect.element(page.getByText(reason).first()).toBeVisible();
    await expect.element(page.getByText("Couldn't send the answer.").first()).toBeVisible();
    expect(launches).toEqual([]);
    expect(messageDispatches()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(draftKey) ?? "null")).toBe("Launch approved");
    expect(cardImages().held).toEqual(["shot.png"]);
  },
);

it("says so when a new-thread answer's upload fails after its ask was left", async () => {
  onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
  await using env = await mountInbox({ view: "inbox" });
  let upload: XMLHttpRequest | null = null;
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (this: XMLHttpRequest) {
    upload = this;
  });
  routeToNewThread("studio/copy");
  await mainRow(/Send the launch note\?/).click();
  const reply = page.getByRole("textbox", { name: "Reply" });
  paste(reply, [imageFile("shot.png")]);
  await vi.waitFor(() => expect(attachedNames()).toEqual(["shot.png"]));
  await userEvent.click(reply);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(upload).not.toBeNull());
  await openFromList(env.router, /How much budget/);
  await vi.waitFor(() => expect(dockedReply()).toBeUndefined());
  upload!.dispatchEvent(new ProgressEvent("error"));
  await expect.element(page.getByText("Couldn't send the answer.").first()).toBeVisible();
  expect(cardImages().held).toEqual(["shot.png"]);
});

it("says so when an image of a new-thread answer turns out unreadable after its ask was left", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = recordLaunches(launches);
  let read = (_: ArrayBuffer) => {};
  const held = new Promise<ArrayBuffer>((resolve) => (read = resolve));
  routeToNewThread("studio/copy");
  await mainRow(/Send the launch note\?/).click();
  const reply = page.getByRole("textbox", { name: "Reply" });
  await expect.element(reply).toBeVisible();
  using bytes = vi.spyOn(Blob.prototype, "arrayBuffer").mockReturnValue(held);
  paste(reply, [new File([PNG], "photo.heic", { type: "image/heic" })]);
  await vi.waitFor(() => expect(bytes).toHaveBeenCalled());
  await userEvent.click(reply);
  await userEvent.keyboard("{Enter}");
  await openFromList(env.router, /How much budget/);
  await vi.waitFor(() => expect(dockedReply()).toBeUndefined());
  read(new ArrayBuffer(16));
  await expect
    .element(page.getByText("'photo.heic' could not be read as an image.").first())
    .toBeVisible();
  expect(launches).toEqual([]);
});

it("saves a new-thread reply's image that is still being taken in as its ask closes", async () => {
  await using env = await mountInbox({ view: "inbox" });
  routeToNewThread("studio/copy");
  await mainRow(/Send the launch note\?/).click();
  const reply = page.getByRole("textbox", { name: "Reply" });
  await expect.element(reply).toBeVisible();
  paste(reply, [imageFile("shot.png")]);
  await act(() => env.router.navigate({ to: "/inbox", search: {} }));
  await vi.waitFor(() => expect(cardImages()).toEqual({ held: ["shot.png"], saved: ["shot.png"] }));
});

it("moves or sends a reply only once a file it is taking in has come", async () => {
  onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
  await using _env = await mountInbox({ view: "inbox", board: RENDER_DESK_BOARD });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = recordLaunches(launches);
  const overThread = queuedRunEditDraftId(
    { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id },
    "inbox:studio/copy",
  );
  await mainRow(/Send the launch note\?/).click();
  await userEvent.click(itemEditor());
  await insertText("Use this");
  await vi.waitFor(() => expect(readComposerDraftPrompt(overThread)).toBe("Use this"));

  // As a file pasted from another chat does while it downloads.
  pendingDraftWork.begin(overThread);
  await changeDestination(/^New thread in render/);
  await expect
    .element(page.getByText("Still bringing attached context into this message.").first())
    .toBeVisible();
  expect(dockedReply()).toBeUndefined();
  expect(readComposerDraftPrompt(overThread)).toBe("Use this");
  pendingDraftWork.end(overThread);
  await changeDestination(/^New thread in render/);
  const reply = page.getByRole("textbox", { name: "Reply" });
  await expect.element(reply).toHaveValue("Use this");

  pendingDraftWork.begin(CARD_DRAFT);
  await userEvent.click(reply);
  await userEvent.keyboard("{Enter}");
  await expect.element(reply).toHaveValue("Use this");
  await reply.fill("Use that");
  pendingDraftWork.end(CARD_DRAFT);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launchTexts(launches)).toEqual(["Board copy: Use that"]));
});

it("keeps a reply that moves to a new thread, and a quote added to it, when the browser's storage is full", async () => {
  const draftKey = "t3code:fork:board-reply:studio/copy";
  await using _env = await mountInbox({ view: "inbox", board: RENDER_DESK_BOARD });
  await mainRow(/Send the launch note\?/).click();
  await userEvent.click(itemEditor());
  await insertText("Use this");
  const setItem = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key === draftKey) throw new DOMException("Full", "QuotaExceededError");
    setItem.call(this, key, value);
  });
  onTestFinished(() => {
    full.mockRestore();
    saveReply("studio/copy", null);
  });
  await changeDestination(/^New thread in render/);
  const reply = page.getByRole("textbox", { name: "Reply" });
  await expect.element(reply).toHaveValue("Use this");
  act(() => appendBoardReplyDraft("studio/copy", "> quoted"));
  await expect.element(reply).toHaveValue("Use this > quoted");
});

it("brings what was typed over a thread to the ask's card when its address opens it", async () => {
  onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
  await using env = await mountInbox({ view: "inbox" });
  useComposerDraftStore
    .getState()
    .setPrompt(
      queuedRunEditDraftId(
        { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id },
        "inbox:studio/copy",
      ),
      "Wait for the numbers",
    );
  routeToNewThread("studio/copy");
  await act(() => env.router.navigate({ to: "/inbox", search: { inboxItem: "studio/copy" } }));
  await expect
    .element(page.getByRole("textbox", { name: "Reply" }))
    .toHaveValue("Wait for the numbers");
});

const REASONING_CODEX = {
  ...CODEX_PROVIDER,
  models: CODEX_PROVIDER.models.map((model) => ({
    ...model,
    capabilities: {
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
          ],
        },
      ],
    },
  })),
};

/** An ask's new thread's own controls, by what each one says. */
const newThreadControls = () => ({
  model: page.getByRole("button", { name: /^(GPT|Claude)/ }),
  permissions: page.getByRole("button", { name: /^Permissions/ }),
  workspace: page.getByRole("combobox", { name: "Workspace" }),
  branch: page.getByRole("combobox", { name: /^Branch/ }),
});

const answerRefs = () =>
  answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: ["main", "release"].map((name) => ({
        name,
        current: name === "main",
        isDefault: name === "main",
        worktreePath: null,
      })),
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 2,
    }),
  );

it("starts an ask's new thread as its project does, or as picked for that ask alone", async () => {
  onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
  const board = structuredClone(BOARD);
  board.desks[0]!.items.push({ id: "berth", type: "do", ask: "Book the berth", when: "now" });
  await using env = await mountInbox({
    view: "inbox",
    providers: [REASONING_CODEX, CLAUDE_PROVIDER],
    board,
    // Hiding the default model only takes it off the list, so the control still names it.
    settings: {
      providerModelPreferences: { codex: { hiddenModels: ["gpt-5.4"], modelOrder: [] } },
    },
  });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = recordLaunches(launches);
  using _refs = answerRefs();
  using _layout = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  routeToNewThread("studio/copy", "studio/budget", "studio/berth");
  const controls = newThreadControls();
  await mainRow(/Send the launch note\?/).click();
  await expect.element(controls.model).toHaveAccessibleName(/GPT-5.4.*Medium/);

  await controls.model.click();
  await page.getByRole("option", { name: /GPT-5.5/ }).click();
  await page.getByRole("radio", { name: /High/ }).click();
  // The answer keys are the picker's while it is open.
  await userEvent.keyboard("2");
  await userEvent.keyboard("{Escape}");
  await expect.element(controls.model).toHaveFocus();
  await controls.permissions.click();
  await page.getByRole("menuitemradio", { name: /^Supervised/ }).click();
  await controls.workspace.click();
  await page.getByRole("option", { name: "New worktree" }).click();
  await expect.element(controls.branch).toHaveAccessibleName(/From main/);
  await controls.branch.click();
  await page.getByRole("option", { name: /release/ }).click();
  await expect.element(controls.branch).toHaveAccessibleName(/From release/);
  expect(launches).toEqual([]);

  // Another ask still starts as the project does.
  await openFromList(env.router, /How much budget/);
  await expect.element(controls.model).toHaveAccessibleName(/GPT-5.4.*Medium/);
  await expect.element(controls.branch).not.toBeInTheDocument();
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Add a safety margin/ })
    .click();
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(launches[0]).toMatchObject({
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
  });
  expect(launches[0]!.modelSelection.options).toBeUndefined();

  await openFromList(env.router, /Send the launch note/);
  await expect.element(controls.model).toHaveAccessibleName(/GPT-5.5.*High/);
  await expect.element(controls.permissions).toHaveAccessibleName(/Supervised/);
  await page.getByRole("article", { name: "Ask" }).getByRole("button", { name: /^Hold/ }).click();
  await vi.waitFor(() => expect(launches).toHaveLength(2));
  expect(launches[1]).toMatchObject({
    modelSelection: {
      instanceId: "codex",
      model: "gpt-5.5",
      options: [{ id: "reasoningEffort", value: "high" }],
    },
    runtimeMode: "approval-required",
    workspaceStrategy: { type: "worktree", baseRef: "release" },
  });
  await vi.waitFor(() =>
    expect(localStorage.getItem("t3code:fork:board-new-thread:studio/copy")).toBeNull(),
  );

  // Picked where the model has more to offer; what goes out is what the control shows.
  localStorage.setItem(
    "t3code:fork:board-new-thread:studio/berth",
    JSON.stringify({
      modelSelection: {
        instanceId: "codex",
        model: "gpt-5.5",
        options: [
          { id: "reasoningEffort", value: "xhigh" },
          { id: "serviceTier", value: "priority" },
        ],
      },
    }),
  );
  await openFromList(env.router, /Book the berth/);
  await expect.element(controls.model).toHaveAccessibleName(/GPT-5.5.*Medium/);
  await page.getByRole("textbox", { name: "Reply" }).fill("Booked");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(3));
  expect(launches[2]!.modelSelection.options).toEqual([{ id: "reasoningEffort", value: "medium" }]);
});

it("drops an ask's picked model where the next project doesn't offer it, and over a thread shows none and forgets it once sent", async () => {
  onTestFinished(() => localStorage.removeItem("t3code:fork:board-new-thread:studio/copy"));
  await using _env = await mountInbox({
    view: "inbox",
    providers: [CODEX_PROVIDER, CLAUDE_PROVIDER],
    board: RENDER_DESK_BOARD,
    settings: {
      projectSettingsOverrides: {
        [OTHER_PROJECT]: { providerInstances: { claudeAgent: { enabled: false } } },
      },
    },
  });
  await mainRow(/Send the launch note\?/).click();
  const { model } = newThreadControls();
  await changeDestination(/^New thread in render/);
  await model.click();
  await page.getByPlaceholder("Search models...").fill("Opus");
  await page.getByRole("option", { name: /Claude Opus 4.6/ }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(model).toHaveAccessibleName(/Claude Opus 4.6/);

  const routes = "t3code:fork:board-answer-routes";
  const route = localStorage.getItem(routes)!;
  localStorage.setItem(routes, route.replaceAll(PROJECT_ID, OTHER_PROJECT));
  window.dispatchEvent(new StorageEvent("storage", { key: routes }));
  await expect.element(model).toHaveAccessibleName(/GPT-5.4/);
  await changeDestination(new RegExp(`Thread ${DESK_THREAD.id}`));
  await expect.element(itemEditor()).toBeVisible();
  expect(document.querySelector("[data-board-new-thread]")).toBeNull();
  await userEvent.click(itemEditor());
  await insertText("Hold it");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  // The thread's own composer answered it, so the next time it is asked starts over.
  await vi.waitFor(() =>
    expect(localStorage.getItem("t3code:fork:board-new-thread:studio/copy")).toBeNull(),
  );
});

it("grows a new-thread reply with its lines up to eight, and sends them as typed", async () => {
  const draftKey = "t3code:fork:board-reply:studio/copy";
  onTestFinished(() => localStorage.removeItem(draftKey));
  await using env = await mountInbox({ view: "inbox" });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = recordLaunches(launches);
  routeToNewThread("studio/copy");
  const open = async (row: RegExp, key: string) => {
    await openFromList(env.router, row);
    await vi.waitFor(() =>
      expect(env.router.state.location.search).toMatchObject({ inboxItem: key }),
    );
  };
  await mainRow(/Send the launch note\?/).click();
  const card = page.getByRole("article", { name: "Ask" });
  const reply = page.getByRole("textbox", { name: "Reply" });
  await expect.element(reply).toBeVisible();
  const field = () => reply.element() as HTMLTextAreaElement;
  const line = Number.parseFloat(getComputedStyle(field()).lineHeight);
  const heightOf = (lines: number) => lines * line + 16;
  const height = () => field().getBoundingClientRect().height;

  await reply.click();
  await userEvent.keyboard("Hold it{Shift>}{Enter}{Enter}{/Shift}Then ask Sam");
  await expect.element(reply).toHaveValue("Hold it\n\nThen ask Sam");
  expect(launches).toEqual([]);
  expect(height()).toBeCloseTo(heightOf(3), 0);

  await reply.fill(Array.from({ length: 12 }, (_, index) => `Line ${index + 1}`).join("\n"));
  expect(height()).toBeCloseTo(heightOf(8), 0);
  expect(field().scrollHeight).toBeGreaterThan(field().clientHeight);
  // Grown, it takes its room from the ask's scroller and never lies over its answers.
  card.getByRole("button", { name: /^Hold/ }).element().scrollIntoView({ block: "end" });
  expect(
    card.getByRole("button", { name: /^Hold/ }).element().getBoundingClientRect().bottom,
  ).toBeLessThanOrEqual(field().getBoundingClientRect().top);

  // A saved draft opens at its full height.
  await reply.fill("One\nTwo\nThree");
  await open(/How much budget/, "studio/budget");
  await open(/Send the launch note/, "studio/copy");
  await expect.element(reply).toHaveValue("One\nTwo\nThree");
  expect(height()).toBeCloseTo(heightOf(3), 0);

  await reply.click();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launchTexts(launches)).toEqual(["Board copy: One\nTwo\nThree"]));
});

it("needs ⌘/Ctrl+Enter for a reply where the chat's Send shortcut asks for it", async () => {
  onTestFinished(() => localStorage.removeItem("t3code:fork:board-reply:studio/copy"));
  await using _env = await mountInbox({ view: "inbox" });
  __setClientSettingsForTests({ ...getClientSettings(), sendShortcut: "mod-enter-multiline" });
  const launches: OrchestrationV2ThreadLaunchInput[] = [];
  using _launch = recordLaunches(launches);
  routeToNewThread("studio/copy");
  await mainRow(/Send the launch note\?/).click();
  const reply = page.getByRole("textbox", { name: "Reply" });
  await reply.click();
  await userEvent.keyboard("One{Shift>}{Enter}{/Shift}Two{Enter}Three");
  await expect.element(reply).toHaveValue("One\nTwo\nThree");
  expect(launches).toEqual([]);
  await userEvent.keyboard("{ControlOrMeta>}{Enter}{/ControlOrMeta}");
  await vi.waitFor(() => expect(launchTexts(launches)).toEqual(["Board copy: One\nTwo\nThree"]));
});

it("puts a failed chat message back in its thread's draft, never in an ask opened over it", async () => {
  await using env = await mountInbox({
    view: "inbox",
    holdCommand: (command) => "text" in command && command.text === "Plain thread instructions",
  });
  const { router } = env;
  await mainRow(/Send the launch note/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  // Threads, with no thread left there before, shows the desk thread the ask was open over.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  await userEvent.click(itemEditor());
  await insertText("Plain thread instructions");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));

  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await userEvent.click(itemEditor());
  await insertText("Launch approved");
  await rejectPendingCommand("The thread is busy.");
  await expect.element(page.getByText(/The thread is busy/).first()).toBeVisible();
  await expect.element(itemEditor()).toHaveTextContent("Launch approved");
  expect(readComposerDraftPrompt({ environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id })).toBe(
    "Plain thread instructions",
  );
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches().map((command) => "text" in command && command.text)).toEqual([
      "Plain thread instructions",
      "Board copy: Launch approved",
    ]),
  );
});

it("still sends when the ask's bot starts working while the answer's image uploads", async () => {
  const board = structuredClone(BOARD);
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  let upload: XMLHttpRequest | null = null;
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (this: XMLHttpRequest) {
    upload = this;
  });
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await userEvent.click(itemEditor());
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
  itemEditor()
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
  await insertText("Launch approved");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(upload).not.toBeNull());

  board.desks[0]!.items[1]!.status = "working";
  await refreshBoard();
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("The bot is working on your answer.")).toBeVisible();
  upload!.dispatchEvent(new ProgressEvent("load"));
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([{ text: "Board copy: Launch approved" }]),
  );
});

it("sends nothing when the ask is rewritten while its spoken answer transcribes", async () => {
  const board = structuredClone(BOARD);
  dictation.holding = true;
  onTestFinished(() => {
    dictation.holding = false;
    dictation.finish = null;
  });
  await using env = await mountInbox({ view: "inbox", board });
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await userEvent.click(itemEditor());
  await insertText("Launch approved");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(dictation.finish).not.toBeNull());

  board.desks[0]!.items[1]!.ask = "Send the launch note to every customer?";
  await refreshBoard();
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("Send the launch note to every customer?")).toBeVisible();
  await act(() => dictation.finish!("Launch approved"));
  await expect
    .element(page.getByText("This ask changed. Read it again before you answer.").first())
    .toBeVisible();
  expect(messageDispatches()).toEqual([]);
  await expect.element(itemEditor()).toHaveTextContent("Launch approved");
});

it("keeps an answer standing when its bot checks the ask while the answer's image uploads", async () => {
  const board = structuredClone(BOARD);
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  let upload: XMLHttpRequest | null = null;
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (this: XMLHttpRequest) {
    upload = this;
  });
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await userEvent.click(itemEditor());
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
  itemEditor()
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
  await insertText("Launch approved");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(upload).not.toBeNull());

  // The desk looks at the ask again, unchanged, before the answer goes out after it.
  const checked = "2098-12-31T23:00:00.000Z";
  board.desks[0]!.items[1]!.checked = checked;
  await refreshBoard();
  const copy = () => readLatestBoardSnapshot().data!.desks[0]!.items[1]!;
  await vi.waitFor(() => expect(copy().checked).toBe(checked));
  // Without fake timers this sets only the date, so the upload and the send still run.
  vi.setSystemTime(new Date("2099-01-01T00:00:00.000Z"));
  try {
    upload!.dispatchEvent(new ProgressEvent("load"));
    await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  } finally {
    vi.useRealTimers();
  }
  await vi.waitFor(() =>
    expect(findBoardSentAnswer(readBoardSentAnswers(), "studio/copy", copy())?.answer).toBe(
      "Launch approved",
    ),
  );
});

it("keeps his pick, marked sent, where an answered ask's choices were when its bot adds a note, and asks again only once its words change", async () => {
  const board = structuredClone(BOARD);
  const ask = board.desks[0]!.items[0]!;
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  const choices = () => card.getByRole("group", { name: "Answers" });
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );

  // Its bot appends a note while he is on another ask.
  ask.details = `${ask.details}\n\nNote: ${Array.from({ length: 80 }, (_, line) => `line ${line}`).join("\n\n")}`;
  ask.checked = "2098-12-31T23:00:00.000Z";
  await refreshBoard();
  await vi.waitFor(() =>
    expect(readLatestBoardSnapshot().data!.desks[0]!.items[0]!.details).toContain("Note:"),
  );
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));
  await tab(/^Running/).click();
  await mainRow(/How much budget/).click();
  await expect.element(card).toMatchTextContent(/Use the maximum\s*Sent .*\d.* to/);
  expect(choices().query()).toBeNull();
  // The bar over the composer says the same while the card's end is out of sight.
  const bar = page.getByRole("region", { name: "Latest ask" });
  await expect.element(bar).toMatchTextContent(/Use the maximum\s*Sent .*\d/);
  expect(bar.getByRole("button", { name: /^Add a safety margin/ }).query()).toBeNull();

  ask.summary = "The largest request doubled.";
  await refreshBoard();
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
  await tab(/^Needs you/).click();
  await mainRow(/How much budget/).click();
  await expect.element(choices()).toBeInTheDocument();
  await expect
    .element(returnedNote())
    .toMatchTextContent(/^Changed since you answered .*\d.*: "Use the maximum"$/);
});

/** A typed answer as the composer sends it: many lines, pasted images, a file. */
const LONG_ANSWER = [
  "short flow: when i click on sign in, nothing happens ![image.png](t3-context://v1/image/image_1)",
  "",
  ...Array.from(
    { length: 8 },
    (_, point) =>
      `${point + 1}. The step after this one loses what was typed, so it has to be entered again.`,
  ),
  "![image.png](t3-context://v1/image/image_2) ![image.png](t3-context://v1/image/image_3)",
  "and [notes.md](t3-context://v1/file/file_1)",
].join("\n");

/** Mounts with the long answer sent on Budget, into a chat that holds it early in a long history. */
async function mountLongAnswer(
  sent: Record<string, unknown> = {},
  withBoard: (
    board: typeof BOARD,
    sentAs: { readonly messageId: string; readonly threadId: ThreadId },
  ) => void = () => {},
) {
  const name = `long-answer-${"messageId" in sent ? "old" : "new"}`;
  const history = threadWithHistory(name, 12);
  const messageId = `${name}-user-2`;
  const thread: FakeThread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "user_message" && item.messageId === messageId
        ? { ...item, text: `Board budget: ${LONG_ANSWER}` }
        : item,
    ),
  };
  const board = budgetIn(thread.id);
  const ask = board.desks[0]!.items[0]!;
  withBoard(board, { messageId, threadId: thread.id });
  const env = await mountInbox({
    view: "inbox",
    board,
    threads: [thread],
    sentAnswers: {
      "studio/budget": {
        ...sentAnswer(ask.ask, LONG_ANSWER, "2099-01-01T08:00:00.000Z"),
        fingerprint: boardAnswerFingerprint({
          ask: ask.ask,
          summary: ask.summary ?? "",
          options: [
            { label: "Use the maximum", recommended: true },
            { label: "Add a safety margin", recommended: false },
          ],
        }),
        threadId: thread.id,
        messageId,
        ...sent,
      },
    },
  });
  return { env, thread, messageId, ask };
}

// Dec 22: a returned ask printed the whole message above its buttons, image links and all.
it("names a returned ask's reason and long answer on one line, whose link lands on the message", async () => {
  const { env: mounted, thread, messageId, ask } = await mountLongAnswer();
  await using env = mounted;
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  // While it stands, its card reads the images as words, and its row leaves the answer out.
  await tab(/^Running/).click();
  await expect.element(mainRow(/How much budget/)).toBeVisible();
  expect(mainList().element().textContent).not.toContain("t3-context");
  await mainRow(/How much budget/).click();
  await expect
    .element(card.getByRole("list", { name: "What you sent" }))
    .toMatchTextContent(/nothing happens \[image\]/);
  expect(document.querySelector("[data-fork-inbox-card]")!.textContent).not.toContain("t3-context");

  ask.summary = "The largest request doubled.";
  await refreshBoard();
  await tab(/^Needs you/).click();
  await mainRow(/How much budget/).click();
  const note = returnedNote();
  await expect
    .element(note)
    .toMatchTextContent(
      /^Changed since you answered .*\d.*: "short flow: .* \[image\] 1\. The step/,
    );
  for (const width of [1400, 390]) {
    await page.viewport(width, 900);
    await vi.waitFor(() => {
      const [reason, preview] = [...note.element().children] as HTMLElement[];
      const box = note.element().getBoundingClientRect();
      expect(box.height).toBeLessThan(20);
      expect(reason!.getBoundingClientRect().right).toBeLessThanOrEqual(box.right);
      expect(reason!.scrollWidth).toBeLessThanOrEqual(reason!.clientWidth);
      expect(preview!.scrollWidth).toBeGreaterThan(preview!.clientWidth);
      // A phone's width can go to the reason alone.
      if (width > 390) expect(preview!.clientWidth).toBeGreaterThan(200);
    });
  }
  expect(card.element().textContent).not.toMatch(/t3-context|image\.png/);

  await page.viewport(1400, 900);
  await note.getByRole("link", { name: /^you answered/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`),
  );
  await vi.waitFor(
    () => {
      const message = document.querySelector<HTMLElement>("[data-citation-highlighted]");
      expect(message?.dataset.assistantCitationSource).toBe(messageId);
      const view = document.querySelector(".messages-timeline-scroll")!.getBoundingClientRect();
      const { top } = message!.getBoundingClientRect();
      expect(top).toBeGreaterThanOrEqual(view.top);
      expect(top).toBeLessThan(view.bottom);
    },
    { timeout: 5_000 },
  );
  expect(page.getByText("The quoted text has changed").query()).toBeNull();
});

it("opens a returned ask's thread from an answer an older build sent, without its message", async () => {
  const { env: mounted, thread, ask } = await mountLongAnswer({ messageId: undefined });
  await using env = mounted;
  ask.summary = "The largest request doubled.";
  await refreshBoard();
  await mainRow(/How much budget/).click();
  await returnedNote().getByRole("link").click();
  await vi.waitFor(() =>
    expect(env.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`),
  );
  expect(env.router.state.location.search).not.toHaveProperty("inboxItem");
});

it("moves an answered ask to Snoozed when its desk gives it a start, and asks again even once that start is cleared", async () => {
  const board = structuredClone(BOARD);
  const ask: { startsAt?: string | null } = board.desks[0]!.items[0]!;
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  const choices = () => card.getByRole("group", { name: "Answers" });
  const returned = /^Snoozed after you answered .*\d.*: "Use the maximum"$/;
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));

  ask.startsAt = "2098-12-31T15:00:00.000Z";
  await refreshBoard();
  await tab(/^Snoozed/).click();
  await mainRow(/How much budget/).click();
  await expect.element(returnedNote()).toMatchTextContent(returned);
  await expect.element(choices()).toBeInTheDocument();

  ask.startsAt = null;
  await refreshBoard();
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
  await tab(/^Needs you/).click();
  await mainRow(/How much budget/).click();
  await expect.element(returnedNote()).toMatchTextContent(returned);
  await expect.element(choices()).toBeInTheDocument();
});

it("shows the questions a bot answered in their own section, and a new one brings the ask back unread with its choices, naming no answer", async () => {
  const board = structuredClone(BOARD);
  const ask = board.desks[0]!.items[0]!;
  const details = ask.details;
  await using env = await mountInbox({ view: "inbox", board });
  const card = page.getByRole("article", { name: "Ask" });
  const choices = () => card.getByRole("group", { name: "Answers" });
  const section = card.getByRole("region", { name: "Your questions" });
  await mainRow(/How much budget/).click();
  await expect.element(choices()).toBeInTheDocument();
  expect(section.query()).toBeNull();
  await userEvent.click(itemEditor());
  await insertText("What counts as a request?");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([
      { text: "Board budget: What counts as a request?" },
    ]),
  );
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));

  const long = Array.from({ length: 30 }, (_, line) => `Step ${line}.`).join("\n\n");
  ask.details = `${details}\n\n## Your questions\n### What counts as a request? · 10:24 PM\nEach render call. See [the guide](https://example.com/guide).\n\n${long}\n\n## Limits\nTen a minute.`;
  await refreshBoard();
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
  await tab(/^Needs you/).click();
  await vi.waitFor(() => expect(unreadRows()).toContain("studio/budget"));
  await mainRow(/How much budget/).click();
  await expect
    .element(section)
    .toMatchTextContent(/^Your questions1What counts as a request\?10:24 PMEach render call/);
  await expect.element(section.getByRole("link", { name: "the guide" })).toBeVisible();
  await expect.element(card.getByRole("heading", { name: "Limits" })).toBeVisible();
  expect(card.element().textContent).not.toMatch(/Your questions.*Limits/);
  await expect.element(choices()).toBeInTheDocument();
  expect(returnedNote().query()).toBeNull();

  // Long answers open in place, and close again.
  const last = section.getByText("Step 29.");
  await expect.element(last).not.toBeInViewport();
  await section.getByRole("button", { name: "Show all" }).click();
  await section.getByRole("button", { name: "Show less" }).click();
  await expect.element(section.getByRole("button", { name: "Show all" })).toBeVisible();
});

/** The text node holding `text` inside `root`, and where it starts there. */
function textAt(root: Element, text: string): [Text, number] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const at = (node as Text).data.indexOf(text);
    if (at >= 0) return [node as Text, at];
  }
  throw new Error(`No text: ${text}`);
}

/** Drags a selection inside `root` from the start of `from` to the end of `to`. */
function dragSelect(root: Element, from: string, to: string) {
  const [start, startAt] = textAt(root, from);
  const [end, endAt] = textAt(root, to);
  const pointer = { bubbles: true, button: 0, isPrimary: true };
  start.parentElement!.dispatchEvent(new PointerEvent("pointerdown", pointer));
  document.getSelection()!.setBaseAndExtent(start, startAt, end, endAt + to.length);
  end.parentElement!.dispatchEvent(new PointerEvent("pointerup", pointer));
  end.parentElement!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
}

const CITE_KEY = [{ key: "mod+l", command: "chat.citeSelection" as const }];
const citeKey = "{ControlOrMeta>}l{/ControlOrMeta}";
const citeToolbar = () => page.getByRole("toolbar", { name: "Selection actions" });
const citeButton = () => page.getByRole("button", { name: "Cite selection in composer" });
const citeComment = () => page.getByRole("textbox", { name: "Comment on selected text" });

it("cites across an ask's summary and details with the shortcut, and the quote goes out as its answer, readable wherever the pick shows", async () => {
  await using env = await mountInbox({ view: "inbox", keybindings: CITE_KEY });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  await mainRow(/How much budget/).click();
  await expect.element(card).toBeVisible();
  // A drag that runs on into the answers stops at the ask's own text; its closed fold stays out.
  dragSelect(card.element(), "expected request", "Add a safety margin");
  await expect.element(citeButton()).toBeVisible();
  await userEvent.keyboard(citeKey);
  await expect.element(citeComment()).toHaveFocus();
  // The answer's digit is text here, and Escape is the comment's.
  await userEvent.keyboard("1 or 2?");
  expect(messageDispatches()).toHaveLength(0);
  await expect.element(citeComment()).toHaveValue("1 or 2?");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(citeComment().query()).toBeNull());
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{End}");
  await insertText("Use the maximum");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));

  const [sent] = messageDispatches() as ReadonlyArray<{ readonly text: string }>;
  expect(sent!.text).toMatch(/^Board budget: \[Assistant quote\]/);
  const [quote] = collectAssistantCitations(sent!.text);
  expect(quote?.citation).toMatchObject({
    threadId: DESK_THREAD.id,
    messageId: `board-ask:${ENVIRONMENT_ID}/studio/budget`,
    text: "expected request.\nRequests above the limit fail. See the fix.",
    comment: "1 or 2?",
  });
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  const pick = "“expected request. Requests above the limit fail. See the fix.” (1 or 2?)";
  await tab(/^Running/).click();
  await mainRow(/How much budget/).click();
  await expect.element(card).toMatchTextContent(pick);
  expect(card.element().textContent).not.toContain("t3-citation");
  // Its bot has it now, and a follow-up can still quote it.
  dragSelect(card.element(), "How much budget", "largest expected");
  await citeButton().click();
  await userEvent.keyboard("{Enter}");
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{End}");
  await insertText("Why this much?");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(2));
  const [, followUp] = messageDispatches() as ReadonlyArray<{ readonly text: string }>;
  expect(followUp!.text).toMatch(/^Board budget: \[Assistant quote\].*Why this much\?$/s);
});

it.each(["full", "split"] as const)(
  "%s: one toolbar follows the selection between a reply and the ask under it, and Escape closes it, not the ask",
  async (layout) => {
    await using env = await mountInbox({ view: "inbox", layout, keybindings: CITE_KEY });
    const card = page.getByRole("article", { name: "Ask" });
    await mainRow(/How much budget/).click();
    await page.getByRole("button", { name: /^Show full conversation/ }).click();
    await expect.element(card.getByText("Your ask")).toBeInTheDocument();
    const reply = await vi.waitFor(() => {
      const node = document.querySelector('[data-assistant-citation-source^="desk-assistant"]');
      expect(node).not.toBeNull();
      return node!;
    });
    reply.scrollIntoView({ block: "center" });
    const words = reply.textContent!.trim().slice(0, 6);
    dragSelect(reply, words, words);
    await expect.element(citeButton()).toBeVisible();
    dragSelect(card.element(), "How much budget", "largest expected");
    await expect.element(citeButton()).toBeVisible();
    expect(citeToolbar().elements()).toHaveLength(1);
    const { search } = env.router.state.location;
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(citeToolbar().query()).toBeNull());
    expect(env.router.state.location.search).toEqual(search);
    dragSelect(card.element(), "How much budget", "largest expected");
    await citeButton().click();
    await expect.element(citeComment()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    // Its chip shows the text on the card that is already open.
    const chip = page.getByRole("link", { name: /^View cited assistant text: How much budget/ });
    await chip.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(card.element()));
    expect(env.router.state.location.search).toEqual(search);
  },
);

/** A quote of an ask, as a message holds it. */
const askQuote = (askId: string, text: string) =>
  serializeAssistantCitation({
    version: 1,
    environmentId: ENVIRONMENT_ID,
    threadId: DESK_THREAD.id,
    messageId: MessageId.make(`board-ask:${ENVIRONMENT_ID}/studio/${askId}`),
    text,
    start: 0,
    end: text.length,
    prefix: "",
    suffix: "",
  });

it.each([
  { name: "opens the ask", askId: "copy", space: "studio", lands: { inboxItem: "studio/copy" } },
  {
    name: "opens the ask in the Space that lists it",
    askId: "copy",
    space: "elsewhere",
    lands: { inboxItem: "studio/copy" },
  },
  {
    name: "opens the closed ask",
    askId: "logo",
    space: "studio",
    lands: { inboxTab: "closed", inboxClosed: "studio/logo" },
  },
  { name: "says the ask is gone", askId: "nope", space: "studio", lands: {}, gone: true },
])("a sent quote of an ask, clicked, $name", async ({ askId, space, lands, gone }) => {
  const history = threadWithHistory("quoter", 1);
  const quoter: FakeThread = {
    ...history,
    ...(space === "elsewhere" ? { projectId: OTHER_PROJECT } : {}),
    items: history.items.map((item) =>
      item.type === "user_message"
        ? { ...item, text: `See ${askQuote(askId, "the draft")}` }
        : item,
    ),
  };
  const desk = BOARD.desks[0]!;
  const done = [
    { id: "logo", ask: "Pick the logo", type: "decide", closedAt: "2099-01-02T10:00:00-06:00" },
  ];
  await using env = await mountInbox({
    view: "threads",
    threads: [quoter],
    board: { ...BOARD, desks: [{ ...desk, done }] },
  });
  const { router } = env;
  await act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${quoter.id}` }));
  await expect
    .element(spaceDot(space === "studio" ? /^Studio/ : /^Elsewhere/))
    .toHaveAttribute("aria-current", "true");
  await page.getByRole("link", { name: /^Go to quoted response: the draft/ }).click();
  await vi.waitFor(() => expect(router.state.location.search).toEqual(lands));
  await expect.element(spaceDot(/^Studio/)).toHaveAttribute("aria-current", "true");
  if (gone) await expect.element(page.getByText("The cited ask is unavailable")).toBeVisible();
  else expect(page.getByText("The cited ask is unavailable").query()).toBeNull();
});

it("offers an answered ask's choices again once its queued answer is removed from the thread", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const card = page.getByRole("article", { name: "Ask" });
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await tab(/^Running/).click();
  await mainRow(/How much budget/).click();
  await expect.element(card).toMatchTextContent(/Use the maximum\s*Sent .+ to/);
  const { messageId } = readBoardSentAnswers()["studio/budget"]!;
  const run = DESK_THREAD.runs[0]!;
  updateFakeThread(
    {
      ...DESK_THREAD,
      runs: [
        run,
        {
          ...run,
          id: RunId.make("run:removed"),
          ordinal: 2,
          userMessageId: MessageId.make(messageId!),
          status: "cancelled",
          startedAt: null,
        },
      ],
    },
    { detail: true },
  );
  await expect.element(card.getByRole("group", { name: "Answers" })).toBeInTheDocument();
  expect(readBoardSentAnswers()["studio/budget"]).toBeUndefined();
});

it("puts an ask back in Needs you, unopened, once its queued answer is removed in the chat (Deep Review r1 #2)", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  const { messageId } = readBoardSentAnswers()["studio/budget"]!;
  const run = DESK_THREAD.runs[0]!;
  const queued = {
    ...run,
    id: RunId.make("run:queued"),
    ordinal: 2,
    userMessageId: MessageId.make(messageId!),
    status: "queued" as const,
    startedAt: null,
    completedAt: null,
  };
  await act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${DESK_THREAD.id}` }));
  updateFakeThread({ ...DESK_THREAD, runs: [run, queued] }, { detail: true });
  await page.getByRole("button", { name: "Remove queued message" }).click();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "queued-run.cancel", runId: queued.id }),
    ),
  );
  await tab(/^Needs you/).click();
  await expect.element(mainRow(/How much budget/)).toBeVisible();
  expect(readBoardSentAnswers()["studio/budget"]).toBeUndefined();
});

let clockAhead = 0;
/** Reads the Board again, as the window regaining focus does a few seconds after the last read. */
async function refreshBoard() {
  clockAhead += 10_000;
  using _clock = vi.spyOn(Date, "now").mockReturnValue(new Date().getTime() + clockAhead);
  window.dispatchEvent(new Event("focus"));
}

it("adds a Board link card's answer to the item composer only for the item it answers", async () => {
  // The Board tab is hidden beside the Inbox; the desk thread's link cards answer in place.
  const history = threadWithHistory("cards", 1);
  const desk: FakeThread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "assistant_message"
        ? {
            ...item,
            text: "[Launch note](t3-board://studio/copy)\n\n[Budget](t3-board://studio/budget)",
          }
        : item,
    ),
  };
  await using env = await mountInbox({
    view: "inbox",
    threads: [desk],
    board: {
      ...BOARD,
      desks: [{ ...BOARD.desks[0]!, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${desk.id}` }],
    },
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await page.getByRole("button", { name: /^Show full conversation/ }).click();
  const cardNode = (key: string) => document.querySelector(`[data-fork-board-card="${key}"]`);
  await vi.waitFor(() => expect(cardNode("studio/budget")).not.toBeNull());
  const card = (key: string) => page.elementLocator(cardNode(key)!);
  const typed = () => itemEditor().element().textContent ?? "";
  const before = typed();
  // Another item, answered in the same desk thread as the open one.
  await card("studio/copy").getByRole("button", { name: "Send the launch note?" }).click();
  await card("studio/copy")
    .getByRole("button", { name: /^Send it/ })
    .click({ modifiers: ["ControlOrMeta"] });
  await expect.element(page.getByText("Open this ask to answer it.")).toBeVisible();
  expect(typed()).toBe(before);

  await card("studio/budget")
    .getByRole("button", { name: "How much budget should each request hold?" })
    .click();
  await card("studio/budget")
    .getByRole("button", { name: /^Add a safety margin/ })
    .click({ modifiers: ["ControlOrMeta"] });
  await vi.waitFor(() => expect(typed()).toMatch(/Add a safety margin$/));
  expect(typed()).not.toContain("Board ");
  expect(messageDispatches()).toEqual([]);
});

it("drops the item view in another Space's Inbox that doesn't list the item", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() => expect(pane()).not.toBeNull());

  // A Space with no thread to return to keeps the route, whose ask it doesn't list.
  localStorage.removeItem("t3code:fork:space-last-threads");
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await vi.waitFor(() => expect(pane()).toBeNull());
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" });
  expect(pane()).toBeNull();
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("1");
  expect(sentBoardAnswers()).toEqual([]);
});

it("answers with a plain 1 while focus is outside a text field, and types it inside one", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const firstRow = mainRow(/How much budget/);
  await expect.element(firstRow).toBeVisible();
  firstRow.element().focus();
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(page.getByText("The draft is ready.")).toBeVisible();
  await userEvent.click(itemEditor());
  await userEvent.keyboard("1");
  await expect.element(itemEditor()).toHaveTextContent("1");
  expect(sentBoardAnswers()).toEqual([]);

  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("2");
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([
      { threadId: DESK_THREAD.id, text: "Board copy: Hold" },
    ]),
  );
});

it.each([
  { press: "click on Send", sends: "Board budget: Reserve more" },
  { press: "answer key", sends: "Board budget: Use the maximum" },
])("drops a second $press made as the next ask opens", async ({ press, sends }) => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const opened = (key: string) =>
    expect(router.state.location.search).toMatchObject({ inboxItem: key });
  // The next ask holds a draft, which a second Send would send.
  await mainRow(/Send the launch note/).click();
  await vi.waitFor(() => opened("studio/copy"));
  await userEvent.click(itemEditor());
  await insertText("Not yet");
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{Escape}");
  await mainRow(/How much budget/).click();
  await vi.waitFor(() => opened("studio/budget"));

  const card = page.getByRole("article", { name: "Ask" });
  const sendButton = () =>
    itemEditor().element().closest("form")!.querySelector<HTMLElement>("button[type=submit]")!;
  if (press === "answer key") {
    await expect.element(card.getByRole("button", { name: /^Use the maximum/ })).toBeVisible();
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("1");
  } else {
    await userEvent.click(itemEditor());
    await insertText("Reserve more");
    await userEvent.click(sendButton());
  }
  const hold = card.getByRole("button", { name: /^Hold/ });
  await vi.waitFor(
    () => {
      opened("studio/copy");
      expect(hold.query()).not.toBeNull();
      expect(itemEditor().element().textContent).toContain("Not yet");
    },
    { interval: 10 },
  );
  const init = { bubbles: true, cancelable: true };
  if (press === "answer key") {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { ...init, key: "1", code: "Digit1" }),
    );
  } else {
    sendButton().dispatchEvent(new MouseEvent("click", { ...init, detail: 2 }));
  }

  // Still open to an answer, so the second press sent none. Any other key counts at once.
  if (press === "answer key") await userEvent.keyboard("2");
  else await hold.click();
  await expect
    .poll(() => sentBoardAnswers().map((answer) => answer.text))
    .toEqual([sends, "Board copy: Hold"]);
});

it("leaves ⌘1 to the composer's stash drawer while it is open", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  // With an empty composer, ⌘S opens the drawer and leaves focus in the editor.
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(document.querySelector("[data-composer-stash-drawer]")).not.toBeNull(),
  );
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  expect(sentBoardAnswers()).toEqual([]);
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});

it("follows remapped Inbox keys, in its hints too, and leaves the old ones alone", async () => {
  await using env = await mountInbox({
    view: "inbox",
    inboxShortcuts: { conversation: "mod+shift+y", answer: "mod+shift+1" },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  const card = page.getByRole("article", { name: "Ask" });
  const toggle = page.getByRole("button", { name: /Show full conversation/ });
  await expect.element(toggle).toBeVisible();
  expect(toggle.element().getAttribute("aria-keyshortcuts")).toMatch(
    /^(Shift\+Meta|Control\+Shift)\+Y$/,
  );
  expect(
    card.getByRole("button", { name: /^Hold/ }).element().getAttribute("aria-keyshortcuts"),
  ).toMatch(/Shift\+(Meta\+)?2$/);
  await toggle.hover();
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="tooltip-popup"]')?.textContent).toMatch(
      /⇧⌘Y|Ctrl\+Shift\+Y/,
    ),
  );

  // The old keys no longer act.
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await userEvent.keyboard("1");
  expect(pane()).not.toBeNull();
  expect(sentBoardAnswers()).toEqual([]);

  await userEvent.keyboard("{ControlOrMeta>}{Shift>}y{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() => expect(pane()).toBeNull());
  await expect.element(card.getByRole("button", { name: /^Hold/ })).toBeVisible();
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}2{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([
      { threadId: DESK_THREAD.id, text: "Board copy: Hold" },
    ]),
  );
});

it("keeps a linked ask in an ask's text a link, not a second card that answers it", async () => {
  const desk = BOARD.desks[0]!;
  const items = desk.items.map((item) =>
    item.id === "budget" ? { ...item, details: "See first:\n\nt3-board://studio/copy" } : item,
  );
  await using env = await mountInbox({
    view: "inbox",
    board: { ...BOARD, desks: [{ ...desk, items }] },
  });
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("See first:")).toBeVisible();
  await expect
    .element(card.getByRole("link", { name: /Send the launch note|studio\/copy/ }))
    .toBeVisible();
  expect(card.getByRole("button", { name: "Open in the Inbox" }).query()).toBeNull();
  expect(card.getByRole("button", { name: /^Send it/ }).query()).toBeNull();
  expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});

it("opens a pull request link from the card in the right panel and stays on the item", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({ view: "inbox", otherOnGitHub: true });
  const { router } = env;
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the fix" }).click();
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  await vi.waitFor(() =>
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, deskRef).surfaces,
    ).toContainEqual(expect.objectContaining({ kind: "pull-request", number: 12 })),
  );
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });

  // A new-thread card has no thread of its own: the link opens beside it on the Inbox page.
  routeToNewThread("studio/budget");
  await act(() => router.navigate({ to: "/inbox", search: { inboxItem: "studio/budget" } }));
  await expect.element(card.getByText("Raised twice last month.")).toBeInTheDocument();
  await card.getByRole("link", { name: "the fix" }).click();
  await expect
    .element(page.getByRole("tablist", { name: "Board panel tabs" }).getByRole("tab"))
    .toHaveTextContent("#12");
  expect(router.state.location.pathname).toBe("/inbox");
  expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" });
  await expect.element(card.getByRole("heading", { name: /How much budget/ })).toBeVisible();
});

/** Studio's Board with the budget ask's file in its desk's open/ folder and its text `details`. */
function boardWithLinkedAsk(details: string) {
  const desk = BOARD.desks[0]!;
  return {
    ...BOARD,
    desks: [
      {
        ...desk,
        items: desk.items.map((item) =>
          item.id === "budget"
            ? { ...item, details, path: "/desks/studio/open/budget-hold.md" }
            : item.id === "copy"
              ? { ...item, path: "/desks/studio/open/copy-launch-note.md" }
              : item,
        ),
        done: [
          {
            id: "stu747",
            ask: "Report privacy",
            summary: "Sent the privacy report.",
            type: "decide",
            labels: [],
            thread: DESK_LINK,
            closedAt: "2099-01-02T10:00:00-06:00",
          },
        ],
      },
    ],
  };
}

const boardPanelTabs = () => page.getByRole("tablist", { name: "Board panel tabs" });

it("opens a relative link to its desk's done item beside the ask, read-only, and leaves a link to no item plain text", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({
    view: "inbox",
    board: boardWithLinkedAsk(
      "Last time: [the privacy report](done/stu747-report-privacy.md) and [an old note](done/stu999-gone.md).",
    ),
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText(/and an old note\./)).toBeVisible();
  expect(card.getByRole("link", { name: "an old note" }).query()).toBeNull();

  await card.getByRole("link", { name: "the privacy report" }).click();
  await vi.waitFor(() => expect(document.querySelector("[data-board-done-item]")).not.toBeNull());
  await expect.element(boardTab().getByText("Report privacy")).toBeVisible();
  await expect.element(boardTab().getByText("Sent the privacy report.")).toBeVisible();
  expect(boardTab().getByRole("button", { name: "Open as ask" }).query()).toBeNull();
  expect(
    boardTab()
      .getByRole("button", { name: /^Send|^Hold|^Use/ })
      .query(),
  ).toBeNull();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});

it("opens a relative done link from the ask's own Board folder, not a same-named desk's open item", async () => {
  closeBoardTabsAfter();
  const live = {
    name: "Studio",
    slug: "studio",
    thread: DESK_LINK,
    items: [{ id: "stu747", type: "decide", ask: "Draft the privacy report?", options: ["Go"] }],
    rows: [],
    today: [],
    errors: [],
  };
  await using env = await mountInbox({
    view: "inbox",
    board: { built: BOARD.built, desks: [live] },
    secondBoard: () =>
      boardWithLinkedAsk("Last time: [the privacy report](done/stu747-report-privacy.md)."),
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio-2/budget" }),
  );
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the privacy report" }).click();
  await vi.waitFor(() => expect(document.querySelector("[data-board-done-item]")).not.toBeNull());
  await expect.element(boardTab().getByText("Sent the privacy report.")).toBeVisible();
  expect(boardTab().getByText("Draft the privacy report?").query()).toBeNull();
});

/** Selects lines 2 to 3 of the file tab's source as a mouse drag would. */
async function selectFileLines() {
  const root = await vi.waitFor(() => {
    const shadow = document.querySelector("diffs-container")?.shadowRoot;
    expect(shadow?.querySelectorAll("[data-line]").length).toBeGreaterThanOrEqual(4);
    return shadow!;
  });
  const rows = root.querySelectorAll<HTMLElement>("[data-line]");
  const scroller = document.querySelector<HTMLElement>(".file-preview-virtualizer")!;
  scroller.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, button: 0, isPrimary: true }),
  );
  document
    .getSelection()!
    .setBaseAndExtent(
      rows[1]!.querySelector("span")!.firstChild!,
      0,
      rows[2]!.querySelector("span")!.firstChild!,
      6,
    );
  document.dispatchEvent(new Event("selectionchange"));
  window.dispatchEvent(
    new PointerEvent("pointerup", { bubbles: true, button: 0, isPrimary: true }),
  );
  window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
}

const QUOTE_BUTTON =
  '[data-file-selection-toolbar] button[aria-label="Quote selection in composer"]';

const quoteButton = () =>
  vi.waitFor(() => {
    const button = document.querySelector<HTMLButtonElement>(QUOTE_BUTTON);
    expect(button).not.toBeNull();
    return button!;
  });

it("opens a file an ask without a thread links beside it, read from its desk's folder", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({
    view: "inbox",
    board: boardWithLinkedAsk("The numbers are in [the plan](notes/plan.txt)."),
    files: { "/desks/studio/open/notes/plan.txt": "line 1\nline 2\nline 3\nline 4\n" },
  });
  const { router } = env;
  routeToNewThread("studio/budget");
  await act(() => router.navigate({ to: "/inbox", search: { inboxItem: "studio/budget" } }));
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the plan" }).click();
  await expect.element(boardPanelTabs().getByRole("tab", { name: "plan.txt" })).toBeVisible();
  const files = Object.values(useRightPanelStore.getState().byThreadKey).flatMap((state) =>
    state.surfaces.filter((surface) => surface.kind === "file"),
  );
  expect(files).toEqual([
    expect.objectContaining({
      relativePath: "/desks/studio/open/notes/plan.txt",
      owner: { environmentId: ENVIRONMENT_ID, root: "/desks/studio" },
    }),
  ]);
  expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" });

  // Its quote goes into the card's reply (r1 #13), and with no ask open there's none to quote into.
  await selectFileLines();
  await userEvent.click(await quoteButton());
  await expect
    .element(page.getByRole("textbox", { name: "Reply" }))
    .toHaveValue('"line 2 line 3" (open/notes/plan.txt L2 to L3)');
  await act(() => router.navigate({ to: "/inbox" }));
  await expect.element(boardPanelTabs().getByRole("tab", { name: "plan.txt" })).toBeVisible();
  await selectFileLines();
  await expect
    .element(page.getByRole("heading", { name: /How much budget/ }))
    .not.toBeInTheDocument();
  expect(document.querySelector(QUOTE_BUTTON)).toBeNull();
});

it("opens a file an ask over its thread links in the thread's panel, read on its desk's machine", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({
    view: "inbox",
    board: boardWithLinkedAsk("The numbers are in [the plan](notes/plan.txt)."),
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the plan" }).click();
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  await vi.waitFor(() =>
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, deskRef).surfaces,
    ).toContainEqual(
      expect.objectContaining({
        kind: "file",
        relativePath: "/desks/studio/open/notes/plan.txt",
        owner: { environmentId: ENVIRONMENT_ID, root: "/desks/studio" },
      }),
    ),
  );
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});

it("views an ask's image from its desk's folder in the ask's own panel, and never loads this computer's copy (followup f#1, f#3)", async () => {
  closeBoardTabsAfter();
  await using _env = await mountInbox({
    view: "inbox",
    board: boardWithLinkedAsk("![before](/desks/studio/open/shots/before.png)"),
  });
  const resources: unknown[] = [];
  using _assets = answerRpc(WS_METHODS.assetsCreateUrl, (input: { resource: unknown }) => {
    resources.push(input.resource);
    return Effect.succeed({ relativeUrl: "/icon-192x192.png", expiresAt: 0 });
  });
  await mainRow(/How much budget/).click();
  const image = page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: "Preview before" });
  await expect.element(image).toBeVisible();
  expect(resources).toContainEqual({
    _tag: "media-file",
    threadId: DESK_THREAD.id,
    path: "/desks/studio/open/shots/before.png",
    hostOnly: true,
  });
  await image.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open in file viewer" }).click();
  await vi.waitFor(() =>
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, {
        environmentId: ENVIRONMENT_ID,
        threadId: DESK_THREAD.id,
      }).surfaces,
    ).toContainEqual(
      expect.objectContaining({
        kind: "file",
        relativePath: "/desks/studio/open/shots/before.png",
        owner: { environmentId: ENVIRONMENT_ID, root: "/desks/studio" },
      }),
    ),
  );
});

it("opens an ask's images as one gallery across its details and folds", async () => {
  const studio = boardWithLinkedAsk("Two takes:\n\n![first take](shots/first.png)");
  const desk = studio.desks[0]!;
  const board = {
    ...studio,
    desks: [
      {
        ...desk,
        items: desk.items.map((item) =>
          item.id === "budget"
            ? { ...item, folds: [{ title: "Shots", text: "![second take](shots/second.png)" }] }
            : item,
        ),
      },
      ...studio.desks.slice(1),
    ],
  };
  await using _env = await mountInbox({ view: "inbox", board });
  // After mounting, over the attachment uploads' stand-in.
  using _assets = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/icon-192x192.png", expiresAt: 0 }),
  );
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  const dialog = page.getByRole("dialog");
  const first = card.getByRole("button", { name: "Preview first take" });
  await expect.element(first).toBeVisible();
  const fold = card.element().querySelector("details")!;
  // A closed fold's images are on the page, so they belong to the gallery before it opens.
  await first.click();
  await vi.waitFor(() => expect(dialog.element().textContent).toContain("first take (1/2)"));
  await page.getByRole("button", { name: "Next media" }).click();
  await vi.waitFor(() => expect(dialog.element().textContent).toContain("second take (2/2)"));
  expect(fold.open).toBe(false);
});

it("keeps a board link in a Markdown file an ask opened a link, never a card that answers another Space's ask", async () => {
  closeBoardTabsAfter();
  using _rendered = { [Symbol.dispose]: () => localStorage.removeItem("t3code.renderMarkdown") };
  const elsewhereChat: FakeThread = {
    ...threadWithHistory("elsewhere-chat", 1),
    projectId: OTHER_PROJECT,
  };
  const studio = boardWithLinkedAsk("The numbers are in [the report](notes/report.md).");
  const other = {
    name: "Other",
    slug: "other",
    thread: `t3-thread://v2/${ENVIRONMENT_ID}/${elsewhereChat.id}`,
    items: [
      {
        id: "vendor",
        type: "decide",
        ask: "Approve the vendor?",
        options: ["Approve it*", "Decline"],
      },
    ],
    rows: [],
    today: [],
    errors: [],
  };
  await using env = await mountInbox({
    view: "inbox",
    threads: [elsewhereChat],
    board: { ...studio, desks: [...studio.desks, other] },
    files: {
      "/desks/studio/open/notes/report.md":
        "Before you pick:\n\n[the vendor](t3-board://other/vendor)\n\n" +
        "Also [the vendor notes](/desks/studio/open/notes/vendor.md).\n",
      "/desks/studio/open/notes/vendor.md":
        "Vendor notes.\n\n[the vendor](t3-board://other/vendor)\n",
    },
  });
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the report" }).click();
  await page.getByRole("button", { name: "Show rendered markdown" }).click();
  await expect.element(page.getByText("Before you pick:")).toBeVisible();
  await expect.element(page.getByRole("link", { name: "the vendor" })).toBeVisible();
  expect(page.getByRole("button", { name: "Approve the vendor?" }).query()).toBeNull();
  expect(page.getByRole("button", { name: /^Approve it/ }).query()).toBeNull();
  expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});

it("keeps a board link a link in a file opened from a read-only item an ask's link opened", async () => {
  closeBoardTabsAfter();
  using _rendered = { [Symbol.dispose]: () => localStorage.removeItem("t3code.renderMarkdown") };
  const elsewhereChat: FakeThread = {
    ...threadWithHistory("elsewhere-chat", 1),
    projectId: OTHER_PROJECT,
  };
  const studio = boardWithLinkedAsk("Do [the launch note](copy-launch-note.md) first.");
  const studioDesk = studio.desks[0]!;
  const other = {
    name: "Other",
    slug: "other",
    thread: `t3-thread://v2/${ENVIRONMENT_ID}/${elsewhereChat.id}`,
    items: [
      {
        id: "vendor",
        type: "decide",
        ask: "Approve the vendor?",
        options: ["Approve it*", "Decline"],
      },
    ],
    rows: [],
    today: [],
    errors: [],
  };
  await using env = await mountInbox({
    view: "inbox",
    threads: [elsewhereChat],
    board: {
      ...studio,
      desks: [
        {
          ...studioDesk,
          items: studioDesk.items.map((item) =>
            item.id === "copy"
              ? { ...item, details: "See [the report](/desks/studio/open/notes/report.md)." }
              : item,
          ),
        },
        other,
      ],
    },
    files: {
      "/desks/studio/open/notes/report.md":
        "Before you pick:\n\n[the vendor](t3-board://other/vendor)\n\n" +
        "Also [the vendor notes](/desks/studio/open/notes/vendor.md).\n",
      "/desks/studio/open/notes/vendor.md":
        "Vendor notes.\n\n[the vendor](t3-board://other/vendor)\n",
    },
  });
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the launch note" }).click();
  await expect.element(boardTab().getByText("Send the launch note?")).toBeVisible();
  await boardTab().getByRole("link", { name: "the report" }).click();
  await page.getByRole("button", { name: "Show rendered markdown" }).click();
  await expect.element(page.getByText("Before you pick:")).toBeVisible();
  await expect.element(page.getByRole("link", { name: "the vendor" })).toBeVisible();
  expect(page.getByRole("button", { name: "Approve the vendor?" }).query()).toBeNull();
  expect(page.getByRole("button", { name: /^Approve it/ }).query()).toBeNull();
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  expect(
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, deskRef).surfaces,
  ).toContainEqual(
    expect.objectContaining({
      kind: "file",
      relativePath: "/desks/studio/open/notes/report.md",
      owner: { environmentId: ENVIRONMENT_ID, root: "/desks/studio" },
    }),
  );
  // A file the report links opens the same way, its board link still a link (r1 #1).
  await page.getByRole("link", { name: "the vendor notes" }).click();
  await expect.element(page.getByText("Vendor notes.")).toBeVisible();
  expect(
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, deskRef).surfaces,
  ).toContainEqual(
    expect.objectContaining({
      kind: "file",
      relativePath: "/desks/studio/open/notes/vendor.md",
      owner: { environmentId: ENVIRONMENT_ID, root: "/desks/studio" },
    }),
  );
  expect(page.getByRole("button", { name: "Approve the vendor?" }).query()).toBeNull();
  expect(page.getByRole("button", { name: /^Approve it/ }).query()).toBeNull();
  expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
  expect(sentBoardAnswers()).toEqual([]);
});

it("quotes a selection from an ask's file tab into the ask's draft, not the thread's", async () => {
  closeBoardTabsAfter();
  const source = "line 1\nline 2\nline 3\nline 4\n";
  await using env = await mountInbox({
    view: "inbox",
    board: boardWithLinkedAsk("The numbers are in [the plan](notes/plan.txt)."),
    files: { "/desks/studio/open/notes/plan.txt": source },
  });
  const deskRef = scopeThreadRef(ENVIRONMENT_ID, DESK_THREAD.id);
  const askDraft = queuedRunEditDraftId(deskRef, "inbox:studio/budget");
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the plan" }).click();
  await selectFileLines();
  await userEvent.click(await quoteButton());
  const comments = (
    target: Parameters<ReturnType<typeof useComposerDraftStore.getState>["getComposerDraft"]>[0],
  ) => useComposerDraftStore.getState().getComposerDraft(target)?.reviewComments ?? [];
  await vi.waitFor(() =>
    expect(comments(askDraft)).toEqual([
      expect.objectContaining({
        filePath: "/desks/studio/open/notes/plan.txt",
        rangeLabel: "L2 to L3",
      }),
    ]),
  );
  expect(comments(deskRef)).toEqual([]);
  expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});

it("opens a link to another open ask beside the ask, read-only, with a way to open it as an ask", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({
    view: "inbox",
    board: boardWithLinkedAsk("Do [the launch note](copy-launch-note.md) first."),
  });
  const { router } = env;
  routeToNewThread("studio/budget");
  await act(() => router.navigate({ to: "/inbox", search: { inboxItem: "studio/budget" } }));
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the launch note" }).click();
  await expect.element(boardTab().getByText("Send the launch note?")).toBeVisible();
  expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" });
  // Its answers are the Inbox's, where its Space lists it.
  expect(boardTab().getByRole("group", { name: "Answers" }).query()).toBeNull();
  expect(
    boardTab()
      .getByRole("button", { name: /^Send it|^Hold/ })
      .query(),
  ).toBeNull();
  expect(boardTab().getByRole("textbox").query()).toBeNull();

  // Escape closes the item's tab, never showing the Board's list.
  boardTab().element().focus();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(boardTab().query()).toBeNull());
  expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" });
  await card.getByRole("link", { name: "the launch note" }).click();

  await boardTab().getByRole("button", { name: "Open as ask" }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
});

it("toggles an ask's panel by the app's right panel key, and keeps it open from ask to ask", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({ view: "inbox", otherOnGitHub: true });
  const { router } = env;
  routeToNewThread("studio/budget", "studio/copy", "studio/offsite", "studio/invoice");
  await act(() => router.navigate({ to: "/inbox", search: { inboxItem: "studio/budget" } }));
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the fix" }).click();
  await expect.element(boardPanelTabs().getByRole("tab", { name: "#12" })).toBeVisible();

  const toggleKey = "{ControlOrMeta>}{Alt>}b{/Alt}{/ControlOrMeta}";
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard(toggleKey);
  await vi.waitFor(() => expect(boardPanelTabs().query()).toBeNull());
  await userEvent.keyboard(toggleKey);
  await expect.element(boardPanelTabs().getByRole("tab", { name: "#12" })).toBeVisible();

  await page.getByRole("button", { name: "Next ask", exact: true }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).not.toMatchObject({ inboxItem: "studio/budget" }),
  );
  expect(router.state.location.pathname).toBe("/inbox");
  await expect.element(boardPanelTabs().getByRole("tab", { name: "#12" })).toBeVisible();
});

it("keeps a pull request open beside the next ask over another thread", async () => {
  closeBoardTabsAfter();
  const second = threadWithHistory("second-desk", 1);
  const desk = BOARD.desks[0]!;
  await using env = await mountInbox({
    view: "inbox",
    otherOnGitHub: true,
    threads: [second],
    board: {
      ...BOARD,
      desks: [
        {
          ...desk,
          items: desk.items.map((item) =>
            item.id === "copy"
              ? { ...item, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${second.id}` }
              : item,
          ),
        },
      ],
    },
  });
  const { router } = env;
  const panelOf = (threadId: string) =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, {
      environmentId: ENVIRONMENT_ID,
      threadId: ThreadId.make(threadId),
    });
  const showsPullRequest = (panel: ReturnType<typeof panelOf>) =>
    panel.isOpen &&
    panel.surfaces.some(
      (surface) =>
        surface.id === panel.activeSurfaceId &&
        surface.kind === "pull-request" &&
        surface.number === 12,
    );
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the fix" }).click();
  await vi.waitFor(() => expect(showsPullRequest(panelOf(DESK_THREAD.id))).toBe(true));

  await page.getByRole("button", { name: "Next ask", exact: true }).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`),
  );
  await vi.waitFor(() => expect(showsPullRequest(panelOf(second.id))).toBe(true));
  // Only the link comes along: the desk thread's own panel is its own.
  expect(panelOf(second.id).surfaces).toHaveLength(1);
});

it("carries only the pull request the ask opened, never the thread's own tab shown once it closes", async () => {
  closeBoardTabsAfter();
  const second = threadWithHistory("second-desk", 1);
  const desk = BOARD.desks[0]!;
  await using env = await mountInbox({
    view: "inbox",
    otherOnGitHub: true,
    threads: [second],
    board: {
      ...BOARD,
      desks: [
        {
          ...desk,
          items: desk.items.map((item) =>
            item.id === "copy"
              ? { ...item, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${second.id}` }
              : item,
          ),
        },
      ],
    },
  });
  const { router } = env;
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  const panelOf = (threadId: string) =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, {
      environmentId: ENVIRONMENT_ID,
      threadId: ThreadId.make(threadId),
    });
  const activeNumber = (threadId: string) => {
    const panel = panelOf(threadId);
    const active = panel.surfaces.find((surface) => surface.id === panel.activeSurfaceId);
    return panel.isOpen && active?.kind === "pull-request" ? active.number : null;
  };
  // The desk thread's own pull request, open from its chat.
  useRightPanelStore.getState().openPullRequest(deskRef, {
    projectId: PROJECT_ID,
    repository: "acme/render",
    number: 99,
    url: "https://github.com/acme/render/pull/99",
  });
  await mainRow(/How much budget/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the fix" }).click();
  await vi.waitFor(() => expect(activeNumber(DESK_THREAD.id)).toBe(12));
  const opened = panelOf(DESK_THREAD.id).activeSurfaceId!;
  await act(() => useRightPanelStore.getState().closeSurface(deskRef, opened));
  expect(activeNumber(DESK_THREAD.id)).toBe(99);

  await page.getByRole("button", { name: "Next ask", exact: true }).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${second.id}`),
  );
  await expect.element(card.getByText("Send the launch note?")).toBeVisible();
  expect(panelOf(second.id).surfaces).toEqual([]);
});

it("sends no answer from a digit pressed while the web context menu is open", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the fix" }).click({ button: "right" });
  await expect.element(page.getByRole("menuitem", { name: "Copy Link" })).toBeVisible();
  await userEvent.keyboard("2");
  await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
  expect(sentBoardAnswers()).toEqual([]);
});

it("sends no answer from a digit pressed in a dialog the app doesn't mark open", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  // As the preview's Browser dialog renders: a plain role="dialog" with a focused button.
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  const dismiss = document.createElement("button");
  dismiss.textContent = "Dismiss";
  dialog.append(dismiss);
  document.body.append(dialog);
  try {
    dismiss.focus();
    await userEvent.keyboard("2");
    expect(sentBoardAnswers()).toEqual([]);
  } finally {
    dialog.remove();
  }
});

it("keeps the Inbox's step keys out of Settings and a focused terminal", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const stepKey = "{ControlOrMeta>}{Shift>}]{/Shift}{/ControlOrMeta}";
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  // A terminal has focus: its own keys come first.
  const terminal = document.createElement("div");
  terminal.dataset.terminalOwner = "drawer";
  terminal.tabIndex = 0;
  document.body.append(terminal);
  try {
    terminal.focus();
    await userEvent.keyboard(stepKey);
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
  } finally {
    terminal.remove();
  }

  await act(() => router.navigate({ to: "/settings/keybindings" }));
  await expect
    .element(page.getByRole("button", { name: /Key for Inbox: Answer 1–9/ }).first())
    .toBeVisible();
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard(openInboxKey);
  expect(router.state.location.pathname).toBe("/settings/keybindings");
  // Settings is no Inbox place: the key opens no ask (the app's own thread step may act).
  await userEvent.keyboard(stepKey);
  expect(router.state.location.search).not.toHaveProperty("inboxItem");
  expect(sentBoardAnswers()).toEqual([]);
});

const ASKING_THREAD: FakeThread = (() => {
  const thread = threadWithHistory("asking", 1);
  const at = DateTime.makeUnsafe("2026-03-17T19:13:00.000Z");
  const requestId = RuntimeRequestId.make("asking-question");
  const nodeId = NodeId.make("asking-node");
  return {
    ...thread,
    items: [
      ...thread.items,
      {
        id: TurnItemId.make("asking-question-item"),
        threadId: thread.id,
        runId: null,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "completed",
        title: null,
        startedAt: at,
        completedAt: at,
        updatedAt: at,
        type: "user_input_request",
        requestId,
        responseMode: "message",
        questions: [
          {
            id: "next",
            header: "Next",
            question: "Which region first?",
            required: true,
            allowCustomAnswer: false,
            options: [
              { label: "East", value: "east", description: "" },
              { label: "West", value: "west", description: "" },
            ],
          },
        ],
      },
    ],
    runtimeRequests: [
      {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: at,
        resolvedAt: null,
      },
    ],
  };
})();

it("leaves a bare digit to the thread's own pending question", async () => {
  const askingLink = `t3-thread://v2/${ENVIRONMENT_ID}/${ASKING_THREAD.id}`;
  await using env = await mountInbox({
    view: "inbox",
    threads: [ASKING_THREAD],
    board: { ...BOARD, desks: [{ ...BOARD.desks[0]!, thread: askingLink }] },
    inboxShortcuts: { jumpToAsk: "mod+1" },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(page.getByText("Which region first?")).toBeVisible();
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("2");
  await expect
    .element(page.getByRole("button", { name: /West/ }).first())
    .toHaveAttribute("aria-pressed", "true");
  expect(sentBoardAnswers()).toEqual([]);
  // A bound Open Ask 1–9, which the question leaves alone, still opens asks.
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
});

it("drops the answer banner while the thread's own question takes the composer's send", async () => {
  const askingLink = `t3-thread://v2/${ENVIRONMENT_ID}/${ASKING_THREAD.id}`;
  await using env = await mountInbox({
    view: "inbox",
    threads: [ASKING_THREAD],
    board: { ...BOARD, desks: [{ ...BOARD.desks[0]!, thread: askingLink }] },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(page.getByText("Which region first?")).toBeVisible();
  expect(answerBanner()).toBeNull();
});

it("leaves a remapped Option+digit answer key to the provider question's answer box", async () => {
  const thread: FakeThread = {
    ...ASKING_THREAD,
    items: ASKING_THREAD.items.map((item) =>
      item.type === "user_input_request"
        ? {
            ...item,
            questions: item.questions.map((question) => ({
              ...question,
              allowCustomAnswer: true,
            })),
          }
        : item,
    ),
  };
  const askingLink = `t3-thread://v2/${ENVIRONMENT_ID}/${thread.id}`;
  await using env = await mountInbox({
    view: "inbox",
    threads: [thread],
    board: { ...BOARD, desks: [{ ...BOARD.desks[0]!, thread: askingLink }] },
    inboxShortcuts: { answer: "alt+2" },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(page.getByText("Which region first?")).toBeVisible();
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{Alt>}2{/Alt}");
  await expect
    .element(page.getByRole("button", { name: /West/ }).first())
    .toHaveAttribute("aria-pressed", "true");
  expect(sentBoardAnswers()).toEqual([]);
});

it("leaves Ctrl+digit in the provider question's answer box to the question, not the Space keys", async () => {
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  onTestFinished(() => platform.mockRestore());
  const askingLink = `t3-thread://v2/${ENVIRONMENT_ID}/${CUSTOM_ANSWER_ASKING_THREAD.id}`;
  await using env = await mountInbox({
    view: "inbox",
    threads: [CUSTOM_ANSWER_ASKING_THREAD],
    board: { ...BOARD, desks: [{ ...BOARD.desks[0]!, thread: askingLink }] },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(page.getByText("Which region first?")).toBeVisible();
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{Control>}2{/Control}");
  await expect
    .element(page.getByRole("button", { name: /West/ }).first())
    .toHaveAttribute("aria-pressed", "true");
  expect(readForkSettings().activeSpaceId).toBe("studio");
  expect(sentBoardAnswers()).toEqual([]);
});

it("leaves Ctrl+digit to an open dialog or menu, not the Space keys, and switches Space outside them", async () => {
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  onTestFinished(() => platform.mockRestore());
  await using _env = await mountInbox({ view: "inbox" });
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  // The snooze picker, focus on its Cancel.
  await moveFromRowMenu("Send the launch note?", "Snooze", "Pick a date…");
  const dialog = page.getByRole("dialog", { name: "Custom snooze" });
  await expect.element(dialog).toBeVisible();
  (dialog.getByRole("button", { name: "Cancel" }).element() as HTMLElement).focus();
  await userEvent.keyboard("{Control>}2{/Control}");
  expect(readForkSettings().activeSpaceId).toBe("studio");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await vi.waitFor(() => expect(dialog.query()).toBeNull());
  // A row's open ⋯ menu.
  await (await rowMenuButton("Send the launch note?")).click();
  await expect.element(page.getByRole("menu")).toBeVisible();
  await userEvent.keyboard("{Control>}2{/Control}");
  expect(readForkSettings().activeSpaceId).toBe("studio");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(page.getByRole("menu").query()).toBeNull());
  // Outside them the key still switches.
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{Control>}2{/Control}");
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
});

it("adds no Board option to the editor while the thread's own question owns it", async () => {
  const thread: FakeThread = {
    ...ASKING_THREAD,
    items: ASKING_THREAD.items.map((item) =>
      item.type === "user_input_request"
        ? {
            ...item,
            questions: item.questions.map((question) => ({ ...question, allowCustomAnswer: true })),
          }
        : item,
    ),
  };
  await using env = await mountInbox({
    view: "inbox",
    threads: [thread],
    board: {
      ...BOARD,
      desks: [{ ...BOARD.desks[0]!, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${thread.id}` }],
    },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(page.getByText("Which region first?")).toBeVisible();
  const notice = page.getByText("Add this option once the thread's question is answered.");
  // The in-Inbox card's ⌘-click.
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Send it/ })
    .click({ modifiers: ["ControlOrMeta"] });
  await expect.element(notice.first()).toBeVisible();
  expect(itemEditor().element().textContent).toBe("");
  // The card over the thread's conversation, through its menu.
  await page.getByRole("button", { name: /^Show full conversation/ }).click();
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /More ways to answer "Send it"/ })
    .click();
  await page.getByRole("menuitem", { name: "Add to my message" }).click();
  await vi.waitFor(() => expect(notice.elements().length).toBeGreaterThan(1));
  expect(itemEditor().element().textContent).toBe("");
  expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
});

it("offers an approval's feedback nowhere in an Inbox ask's composer, and answers the ask with a typed send", async () => {
  const requestId = RuntimeRequestId.make("asking-approval");
  const thread: FakeThread = {
    ...ASKING_THREAD,
    items: ASKING_THREAD.items.filter((item) => item.type !== "user_input_request"),
    runtimeRequests: ASKING_THREAD.runtimeRequests!.map((request) => ({
      ...request,
      id: requestId,
      kind: "command" as const,
      responseCapability: {
        type: "live" as const,
        providerSessionId: ProviderSessionId.make("active"),
        supportsFeedback: true,
      },
    })),
  };
  await using env = await mountInbox({
    view: "inbox",
    threads: [thread],
    board: {
      ...BOARD,
      desks: [{ ...BOARD.desks[0]!, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${thread.id}` }],
    },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  // With the conversation hidden, the card says the thread waits on an approval.
  const card = page.getByRole("article", { name: "Ask" });
  const approvalNote = card.getByText("This thread is waiting for your approval.", {
    exact: false,
  });
  await expect.element(approvalNote).toBeVisible();
  await card.getByRole("button", { name: "Show conversation", exact: true }).click();
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  // The Answering banner carries it, so it adds no layer over the message box until opened.
  const folded = page.getByRole("button", {
    name: "Needs approval",
    exact: true,
    expanded: false,
  });
  await expect.element(folded).toBeVisible();
  expect(folded.element().closest("[data-chat-composer-form]")).not.toBeNull();
  expect(statusPill()).toBeNull();
  expect(approve.query()).toBeNull();
  await folded.click();
  await expect.element(approve).toBeVisible();
  expect(approvalNote.query()).toBeNull();
  expect(answerBanner()?.textContent).toMatch(/^Answering: Send the launch note\?/);
  expect(page.getByText("Send feedback to decline this request").query()).toBeNull();
  await userEvent.click(itemEditor());
  await insertText("Do not publish the package");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  expect(
    dispatchedCommands()
      .filter((command) => command.type !== "thread.visit")
      .map((command) => [
        command.type,
        "text" in command ? command.text : null,
        "dispatchMode" in command ? command.dispatchMode?.type : null,
      ]),
  ).toEqual([["message.dispatch", "Board copy: Do not publish the package", "queue_after_active"]]);
  // The Inbox moves on to the thread's next ask, where the approval still waits on its controls.
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await card.getByRole("button", { name: "Show conversation", exact: true }).click();
  await expect.element(page.getByRole("button", { name: "Decline", exact: true })).toBeVisible();
  await approve.click();
  await vi.waitFor(() =>
    expect(
      dispatchedCommands().filter((command) => command.type === "runtime-request.respond"),
    ).toEqual([expect.objectContaining({ requestId, decision: "accept" })]),
  );
});

const CUSTOM_ANSWER_ASKING_THREAD: FakeThread = {
  ...ASKING_THREAD,
  items: ASKING_THREAD.items.map((item) =>
    item.type === "user_input_request"
      ? {
          ...item,
          questions: item.questions.map((question) => ({ ...question, allowCustomAnswer: true })),
        }
      : item,
  ),
};

it("tells a buttonless ask's card to finish the thread's question first, folded or not", async () => {
  const desk = BOARD.desks[0]!;
  await using env = await mountInbox({
    view: "inbox",
    threads: [CUSTOM_ANSWER_ASKING_THREAD],
    board: {
      ...BOARD,
      desks: [
        {
          ...desk,
          thread: `t3-thread://v2/${ENVIRONMENT_ID}/${CUSTOM_ANSWER_ASKING_THREAD.id}`,
          items: desk.items.map((item) => (item.id === "copy" ? { ...item, options: [] } : item)),
        },
      ],
    },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(page.getByText("Which region first?")).toBeVisible();
  const card = page.getByRole("article", { name: "Ask" });
  const finishFirst = card.getByText("Finish the thread's question first.", { exact: false });
  await expect.element(finishFirst).toBeVisible();
  expect(card.getByText("Type your answer below.", { exact: false }).query()).toBeNull();
  await page.getByRole("button", { name: /^Show full conversation/ }).click();
  await expect.element(page.getByRole("button", { name: /^Hide conversation/ })).toBeVisible();
  await expect.element(finishFirst).toBeVisible();
  expect(card.getByText("Type your answer below.", { exact: false }).query()).toBeNull();
});

it("advertises no answer key on the Board's buttons that the thread's question takes", async () => {
  await using env = await mountInbox({
    view: "inbox",
    threads: [ASKING_THREAD],
    board: {
      ...BOARD,
      desks: [
        { ...BOARD.desks[0]!, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${ASKING_THREAD.id}` },
      ],
    },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect.element(page.getByText("Which region first?")).toBeVisible();
  const pick = page.getByRole("article", { name: "Ask" }).getByRole("button", { name: /^Send it/ });
  await expect.element(pick).toBeVisible();
  expect(pick.element().getAttribute("aria-keyshortcuts")).toBeNull();
  expect(pick.element().querySelector("kbd")).toBeNull();
  // Its click still answers the ask.
  await pick.click();
  await vi.waitFor(() =>
    expect(messageDispatches().map((command) => "text" in command && command.text)).toEqual([
      "Board copy: Send it",
    ]),
  );
});

it("queues an Inbox ask's answer on a turn waiting for approval, never offering to steer it", async () => {
  const thread: FakeThread = {
    ...ASKING_THREAD,
    items: ASKING_THREAD.items.filter((item) => item.type !== "user_input_request"),
    runtimeRequests: ASKING_THREAD.runtimeRequests!.map((request) => ({
      ...request,
      id: RuntimeRequestId.make("waiting-approval"),
      kind: "command" as const,
      responseCapability: {
        type: "live" as const,
        providerSessionId: ProviderSessionId.make("active"),
        supportsFeedback: true,
      },
    })),
    working: "waiting",
    runs: [{ ...ASKING_THREAD.runs[0]!, status: "waiting", completedAt: null }],
  };
  await using env = await mountInbox({
    view: "inbox",
    threads: [thread],
    board: {
      ...BOARD,
      desks: [{ ...BOARD.desks[0]!, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${thread.id}` }],
    },
  });
  const { router } = env;
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await expect
    .element(page.getByText("This thread is waiting for your approval.", { exact: false }))
    .toBeVisible();
  await userEvent.click(itemEditor());
  await insertText("Do not publish");
  const submit = page.getByRole("button", { name: /^(Queue|Steer|Submit) message$/ });
  await expect.element(submit).toHaveAccessibleName("Queue message");
  await submit.click();
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  expect(
    dispatchedCommands()
      .filter((command) => command.type !== "thread.visit")
      .map((command) => [
        command.type,
        "text" in command ? command.text : null,
        "dispatchMode" in command ? command.dispatchMode?.type : null,
      ]),
  ).toEqual([["message.dispatch", "Board copy: Do not publish", "queue_after_active"]]);
});

it("sends no answer from a card the maximized right panel hides", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  const card = page.getByRole("article", { name: "Ask" });
  await card.getByRole("link", { name: "the fix" }).click();
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  await act(() => useRightPanelStore.getState().setMaximized(deskRef, true));
  try {
    await vi.waitFor(() =>
      expect(document.querySelector('[data-chat-column-maximized-away="true"]')).not.toBeNull(),
    );
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("1");
    await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
    expect(sentBoardAnswers()).toEqual([]);
  } finally {
    await act(() => useRightPanelStore.getState().setMaximized(deskRef, false));
  }
});

it("opens the focused list row with a remapped Open key", async () => {
  await using env = await mountInbox({ view: "inbox", inboxShortcuts: { listOpen: "o" } });
  const { router } = env;
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/budget"));
  await userEvent.keyboard("{ArrowDown}");
  expect(focusedKey()).toBe("studio/copy");
  await userEvent.keyboard("o");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
});

it("brings an Inbox place back whole on Back, and a row's move never opens another ask", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  routeToNewThread("studio/copy");
  await mainRow(/Send the launch note\?/).click();
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("The draft is ready.")).toBeVisible();
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(onThreads(router)).toBe(true));
  // Back to the card's entry is the Inbox again: the card, its moves and all.
  await act(() => router.history.back());
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({ inboxItem: "studio/copy" }),
  );
  await expect.element(card.getByText("The draft is ready.")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Snooze", exact: true })).toBeVisible();

  // A row's move goes out from the list without opening the next ask.
  await act(() => router.navigate({ to: "/inbox" }));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await moveFromRowMenu("How much budget should each request hold?", "Snooze", "No wake time");
  await vi.waitFor(() => expect(sentBoardAnswers()).toHaveLength(1));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/copy"]));
  expect(router.state.location.pathname).toBe("/inbox");
  expect(router.state.location.search).toEqual({});
});

/** An ask's ⋯ in the main list, shown by the pointer on its row. */
async function rowMenuButton(ask: string) {
  const more = mainList().getByRole("button", { name: `More for ${ask}` });
  await expect.element(more).toBeInTheDocument();
  await userEvent.hover(more.element().closest('[role="listitem"]')!);
  return more;
}

/** Picks `path` (a submenu's label, then its item) from an ask's ⋯ menu in the main list. */
async function moveFromRowMenu(ask: string, ...path: ReadonlyArray<string>) {
  await (await rowMenuButton(ask)).click();
  for (const name of path) await page.getByRole("menuitem", { name, exact: true }).click();
}

it("snoozes an ask from its row's menu on Central Time, lists it in Snoozed at once, and wakes it", async () => {
  await using _env = await mountInbox({ view: "inbox" });
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await moveFromRowMenu("Send the launch note?", "Snooze", "Tomorrow 9 AM");
  // The time itself is on Central Time (see inboxMoves.logic.test.ts).
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([
      {
        threadId: DESK_THREAD.id,
        text: expect.stringMatching(
          /^Board copy: Snooze until \d{4}-\d{2}-\d{2} \d{1,2}:00 [AP]M$/,
        ),
      },
    ]),
  );
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget"]));
  await expect.element(tab(/^Snoozed/)).toMatchTextContent(chipCount(4));
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(1));
  await tab(/^Snoozed/).click();
  // Soonest first: this Mac's snooze, then the Board's own start time, then those with none.
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual([
      "studio/copy",
      "studio/renewal",
      "studio/offsite",
      "studio/invoice",
    ]),
  );
  await expect
    .element(mainRow(/Send the launch note/))
    .toMatchTextContent(/Wakes tomorrow 9:00\sAM/);

  // Change time on the Board's own snooze, then Wake now on this Mac's.
  await moveFromRowMenu("Renew the domain", "Change time", "Later today");
  await vi.waitFor(() => expect(sentBoardAnswers()).toHaveLength(2));
  expect(sentBoardAnswers()[1]).toMatchObject({
    text: expect.stringMatching(
      /^Board renewal: Snooze until \d{4}-\d{2}-\d{2} \d{1,2}:\d{2} [AP]M$/,
    ),
  });
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks()).slice(0, 2)).toEqual(["studio/renewal", "studio/copy"]),
  );
  await expect.element(mainRow(/Renew the domain/)).toMatchTextContent(/Wakes (today|tomorrow) /);
  await moveFromRowMenu("Send the launch note?", "Wake now");
  await vi.waitFor(() =>
    expect(sentBoardAnswers().at(-1)).toMatchObject({ text: "Board copy: Unpark" }),
  );
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual(["studio/renewal", "studio/offsite", "studio/invoice"]),
  );
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
});

it("opens the open ask's snooze times from Snooze in one click, picks one by key and gives focus back on Escape", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  const snooze = page.getByRole("button", { name: "Snooze", exact: true });
  await snooze.click();
  const menu = page.getByRole("menu");
  await expect.element(menu).toBeVisible();
  expect(
    menu
      .getByRole("menuitem")
      .elements()
      .map((item) => item.textContent),
  ).toEqual(["Later today", "Tomorrow 9 AM", "Monday 9 AM", "Pick a date…", "No wake time"]);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.activeElement).toBe(snooze.element()));
  expect(page.getByRole("menu").query()).toBeNull();

  // A Saturday, so Tomorrow and Monday name different days.
  const now = new Date("2026-12-19T15:00:00.000Z");
  using _clock = { [Symbol.dispose]: () => void vi.useRealTimers() };
  vi.setSystemTime(now);
  await snooze.click();
  const tomorrow = inboxSnoozeTimes(now).tomorrow;
  await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([
      {
        threadId: DESK_THREAD.id,
        text: `Board budget: ${inboxMoveAnswer({ kind: "snooze", until: tomorrow })}`,
      },
    ]),
  );
});

it("snoozes the open ask with no wake time from its card, opens the next, then wakes it", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("menuitem", { name: "No wake time", exact: true }).click();
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([
      { threadId: DESK_THREAD.id, text: "Board budget: Park" },
    ]),
  );
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );

  await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "snoozed" } }));
  // Untimed asks list oldest first, and one the bot never checked counts as the newest.
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual([
      "studio/renewal",
      "studio/budget",
      "studio/offsite",
      "studio/invoice",
    ]),
  );
  await expect.element(mainRow(/How much budget/)).toMatchTextContent("No wake time");
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));
  await mainList()
    .getByRole("listitem")
    .filter({ hasText: /How much budget/ })
    .getByRole("button", { name: "Wake now" })
    .click();
  await vi.waitFor(() =>
    expect(sentBoardAnswers().at(-1)).toMatchObject({ text: "Board budget: Unpark" }),
  );
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual(["studio/renewal", "studio/offsite", "studio/invoice"]),
  );
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
});

it("puts an ask back and says why when its No wake time doesn't go out", async () => {
  await using _env = await mountInbox({
    view: "inbox",
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await moveFromRowMenu("Send the launch note?", "Snooze", "No wake time");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  // Moved while it goes out, never in progress, and not kept until it has gone: a reload
  // now shows the Board's own placement.
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget"]));
  await expect.element(tab(/^Snoozed/)).toMatchTextContent(chipCount(4));
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(1));
  expect(localStorage.getItem("t3code:fork:inbox-moves") ?? "").not.toContain("studio/copy");
  await rejectPendingCommand("The thread is gone.");
  await expect.element(page.getByText("Couldn't send the answer.")).toBeVisible();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await expect.element(tab(/^Snoozed/)).toMatchTextContent(chipCount(3));
  expect(localStorage.getItem("t3code:fork:inbox-moves") ?? "").not.toContain("studio/copy");
});

it("offers no move for an ask the bot is working on, from its row or its card", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await tab(/^Running/).click();
  // Its card has nothing but the ask to open.
  await expect.element(mainRow(/Deploy the fix\?/)).toBeVisible();
  expect(
    mainList()
      .getByRole("button", { name: /^(More for|Snooze) Deploy/ })
      .query(),
  ).toBeNull();

  await mainRow(/Deploy the fix\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/deploy" }),
  );
  const card = page.getByRole("article", { name: "Ask" });
  await expect.element(card.getByText("The bot is working on your answer.")).toBeVisible();
  expect(page.getByRole("button", { name: "Snooze", exact: true }).query()).toBeNull();
  expect(sentBoardAnswers()).toEqual([]);
});

it("sends nothing when a picked snooze time outlives the ask it was opened for", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pick a date…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Custom snooze" });
  await expect.element(dialog).toBeVisible();
  // The user steps on to another ask while the picker is still up.
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id },
      search: { inboxItem: "studio/copy" },
    }),
  );
  await dialog.getByRole("button", { name: "Snooze", exact: true }).click();
  await expect.element(page.getByText("Nothing was sent.")).toBeVisible();
  expect(sentBoardAnswers()).toEqual([]);
  expect(localStorage.getItem("t3code:fork:inbox-moves")).toBeNull();
});

it("sends nothing when the picker is confirmed after Back to another tab", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "snoozed" } }));
  await act(() => router.navigate({ to: "/inbox" }));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await moveFromRowMenu("Send the launch note?", "Snooze", "Pick a date…");
  const dialog = page.getByRole("dialog", { name: "Custom snooze" });
  await expect.element(dialog).toBeVisible();
  await act(() => router.history.back());
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "snoozed" }));
  await dialog.getByRole("button", { name: "Snooze", exact: true }).click();
  await expect.element(page.getByText("Nothing was sent.")).toBeVisible();
  expect(sentBoardAnswers()).toEqual([]);
  expect(localStorage.getItem("t3code:fork:inbox-moves")).toBeNull();
});

it("sends nothing when the app leaves the ask for a thread while the picker is up", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pick a date…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Custom snooze" });
  await expect.element(dialog).toBeVisible();
  // A link elsewhere in the app opens a thread meanwhile.
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: OTHER_THREAD.id },
    }),
  );
  await vi.waitFor(() => expect(document.querySelector("[data-fork-inbox-pane]")).toBeNull());
  await dialog.getByRole("button", { name: "Snooze", exact: true }).click();
  await expect.element(page.getByText("Nothing was sent.")).toBeVisible();
  expect(sentBoardAnswers()).toEqual([]);
});

it("retires an unpark once the ask is answered, so it leaves Needs you for Running", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  // A link saved while Parked was a tab opens Snoozed.
  await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "parked" } as never }));
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxTab: "snoozed" }),
  );
  await moveFromRowMenu("Plan the offsite", "Wake now");
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([{ text: "Board offsite: Unpark" }]),
  );
  await tab(/^Needs you/).click();
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy", "studio/offsite"]),
  );
  await mainRow(/Plan the offsite/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/offsite" }),
  );
  await userEvent.click(itemEditor());
  await insertText("Book the lake house");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentBoardAnswers()).toHaveLength(2));
  await act(() => router.navigate({ to: "/inbox" }));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]));
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(acting())).toContain("studio/offsite"));
  await vi.waitFor(() =>
    expect(localStorage.getItem("t3code:fork:inbox-moves") ?? "").not.toContain("studio/offsite"),
  );
});

// Activity in the future never ages, so these rows stay fresh whenever the suite runs.
const BUILD_THREAD: FakeThread = {
  ...threadWithHistory("build", 1),
  working: "running",
  activeAt: "2099-01-01T10:00:00.000Z",
};
const REVIEW_THREAD: FakeThread = {
  ...threadWithHistory("review", 1),
  working: "waiting",
  activeAt: "2099-01-01T09:00:00.000Z",
};
const BUILD_LANES: ReadonlyArray<FakeThread> = [
  {
    ...threadWithHistory("lane-tests", 1),
    title: "Run the tests",
    delegatedTaskOf: BUILD_THREAD.id,
    working: "running",
    activeAt: "2099-01-01T11:00:00.000Z",
  },
  {
    ...threadWithHistory("lane-docs", 1),
    title: "Check the docs",
    delegatedTaskOf: BUILD_THREAD.id,
    working: "waiting",
    activeAt: "2099-01-01T08:00:00.000Z",
  },
];
// Running since the fixtures' shared time in March 2026, long idle.
const STALE_THREAD: FakeThread = { ...threadWithHistory("stale", 1), working: "running" };
const threadKey = (thread: FakeThread) => `${ENVIRONMENT_ID}:${thread.id}`;

const BOARD_AT_WORK = {
  ...BOARD,
  desks: [
    {
      ...BOARD.desks[0]!,
      items: [
        ...BOARD.desks[0]!.items,
        {
          id: "migrate",
          type: "do",
          ask: "Migrate the database",
          when: "now",
          status: "working",
          domain: "ops",
          checked: "2026-12-01T09:00:00-06:00",
        },
      ],
      rows: [
        {
          id: "W1",
          section: "Work",
          cols: ["What", "Who"],
          cells: ["Ship the render fix", "Dana"],
          blocked_by: ["W0"],
          domain: "ops",
        },
      ],
    },
  ],
};

it("lists answered asks on Running, stuck first, then bots' working threads, with no work rows, Today or jobs", async () => {
  scheduledJobs.tasks = [
    {
      id: ScheduledTaskId.make("nightly"),
      title: "Nightly backup",
      prompt: "Back up",
      enabled: true,
      schedule: { type: "interval", everyMs: 3_600_000 },
      projectId: PROJECT_ID,
      threadId: DESK_THREAD.id,
      sendMode: "queue",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      createdBy: "user",
      creationSource: "web",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      nextRunAt: null,
      lastRunAt: "2026-11-25T08:00:00.000Z",
      lastRunStatus: "failed",
      lastRunError: "Disk full",
      runCount: 3,
    },
  ];
  onTestFinished(() => {
    scheduledJobs.tasks = [];
  });
  const board = {
    ...BOARD_AT_WORK,
    desks: [
      {
        ...BOARD_AT_WORK.desks[0]!,
        today: [{ t: "2026-12-18T09:00:00-06:00", text: "Shipped the fix" }],
      },
    ],
  };
  await using _env = await mountInbox({
    view: "inbox",
    board,
    threads: [BUILD_THREAD, REVIEW_THREAD, ...BUILD_LANES, STALE_THREAD],
  });
  await tab(/^Running/).click();
  // Each ask a compact card, "Working on your answer: <ask> · <thread>" and its age; one
  // unchecked for 3 hours first, marked stuck.
  await vi.waitFor(() => expect(rowKeys(acting())).toEqual(["studio/migrate", "studio/deploy"]));
  const migrate = acting()
    .getByRole("button", { name: /Working on your answer: / })
    .first();
  await expect.element(migrate).toMatchTextContent(/^Working on your answer: \S.* · \S/);
  await expect.element(migrate.getByRole("img", { name: "Stuck" })).toBeVisible();
  expect(
    getComputedStyle(acting().element().querySelector("[data-inbox-row]")!).borderTopWidth,
  ).toBe("1px");
  // Then the bots' lanes at work, and nothing else: not the user's own running threads, no work
  // waiting on others, no Today or jobs.
  expect(rowKeys(mainList())).toEqual([
    "studio/migrate",
    "studio/deploy",
    ...BUILD_LANES.map(threadKey),
  ]);
  expect(page.getByText("Shipped the fix").query()).toBeNull();
  expect(page.getByText("Ship the render fix").query()).toBeNull();
  expect(page.getByText("Nightly backup").query()).toBeNull();
  expect(page.getByRole("region", { name: "Scheduled jobs" }).query()).toBeNull();
  // Its count is the answered asks and the lanes, whatever the picks.
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(4));
  await pickFilter(/^Ops/, "menuitemcheckbox");
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(4));
  await clearFilter();
  // The Recently closed link still ends it.
  await expect.element(mainList().getByRole("button", { name: /^Recently closed/ })).toBeVisible();
});

const SETTLED_THREAD: FakeThread = {
  ...threadWithHistory("wrapped", 1),
  settledAt: "2099-01-01T09:00:00.000Z",
};
// Settled in March 2026, long before the week Closed lists.
const OLD_SETTLED_THREAD: FakeThread = {
  ...threadWithHistory("long-done", 1),
  settledAt: "2026-03-17T19:12:28.000Z",
};
const sentAnswer = (ask: string, answer: string, sentAt: string, summary = "") => ({
  answer,
  ask,
  domain: "ops",
  labels: [],
  fingerprint: boardAnswerFingerprint({ ask, summary, options: [] }),
  sentAt,
  environmentId: ENVIRONMENT_ID,
  threadId: DESK_THREAD.id,
});

const BOARD_WITH_DONE = {
  ...BOARD,
  desks: [
    {
      ...BOARD.desks[0]!,
      done: [
        {
          id: "logo",
          ask: "Pick the logo",
          summary: "Went with the round one.",
          type: "decide",
          domain: "money",
          labels: [],
          thread: DESK_LINK,
          closedAt: "2099-01-02T10:00:00-06:00",
        },
        {
          id: "hosting",
          ask: "Move hosting?",
          summary: "Moved to the new host.",
          type: "decide",
          domain: "ops",
          labels: [],
          thread: DESK_LINK,
          closedAt: "2099-01-01T07:00:00-06:00",
        },
        {
          id: "archive",
          ask: "Archive the old site?",
          summary: "",
          type: "do",
          domain: "ops",
          labels: [],
          thread: DESK_LINK,
          closedAt: "2026-03-01T10:00:00-06:00",
        },
      ],
    },
    // A desk whose board.py lists no `done` yet.
    { name: "Lab", slug: "lab", thread: DESK_LINK, items: [], rows: [], today: [], errors: [] },
  ],
};

it("lists what closed in the last week: the desks' done asks, answered asks that left the Board, and settled threads", async () => {
  await using env = await mountInbox({
    view: "inbox",
    board: BOARD_WITH_DONE,
    threads: [SETTLED_THREAD, OLD_SETTLED_THREAD],
    sentAnswers: {
      // Gone from a desk without `done`: listed from this record.
      "lab/rotate": sentAnswer("Rotate the keys?", "Rotate now", "2099-01-01T12:00:00.000Z"),
      // Also in the desk's `done`, which wins.
      "studio/hosting": sentAnswer(
        "Move hosting?",
        "Yes",
        "2099-01-01T08:00:00.000Z",
        "Moved to the new host.",
      ),
      "lab/old": sentAnswer("Renew the cert?", "Renew", "2026-03-01T12:00:00.000Z"),
    },
  });
  const { router } = env;
  // Closed opens from the link that ends each list, with its count.
  const recentlyClosed = mainList().getByRole("button", { name: /^Recently closed/ });
  await expect.element(recentlyClosed).toMatchTextContent(chipCount(4));
  await recentlyClosed.click();
  await vi.waitFor(() =>
    expect(rowKeys(mainList())).toEqual([
      "studio/logo",
      "studio/hosting",
      "lab/rotate",
      threadKey(SETTLED_THREAD),
    ]),
  );
  // An answer from here shows over the desk's summary; one the bot closed alone says so.
  await expect.element(mainRow(/Move hosting/)).toMatchTextContent("You answered: Yes");
  await expect.element(mainRow(/Rotate the keys/)).toMatchTextContent("You answered: Rotate now");
  await expect.element(mainRow(/Pick the logo/)).toMatchTextContent("Went with the round one.");
  await expect.element(mainRow(/Pick the logo/)).toMatchTextContent("Closed by the bot");
  // Money keeps Money's closed asks and the settled thread.
  await pickFilter(/^Money/, "menuitemcheckbox");
  await vi.waitFor(() =>
    expect(rowKeys(mainList())).toEqual(["studio/logo", threadKey(SETTLED_THREAD)]),
  );
  await clearFilter();

  await mainRow(/Thread wrapped/).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${SETTLED_THREAD.id}`),
  );
});

const searchKey = "{ControlOrMeta>}f{/ControlOrMeta}";
const searchField = () => page.getByRole("searchbox", { name: "Search the list" });
const marks = (scope: ReturnType<typeof page.getByRole>) =>
  [...(scope.query()?.querySelectorAll("[data-inbox-search-match]") ?? [])].map(
    (mark) => mark.textContent,
  );

it("searches the list as you type, on asks, summaries, details, desks and threads, marking matches", async () => {
  await using _env = await mountInbox({ view: "inbox" });
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(2));
  await userEvent.keyboard(searchKey);
  await expect.element(searchField()).toHaveFocus();
  // Details aren't on the row, but they match.
  await userEvent.keyboard("LIMIT");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/budget"]));
  await expect.element(mainList().getByText("1 result")).toBeVisible();
  // A summary, any case, marked where it shows.
  await userEvent.clear(searchField());
  await userEvent.keyboard("draft");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/copy"]));
  expect(marks(mainRow(/Send the launch note/))).toEqual(["draft"]);
  // The desk's name.
  await userEvent.clear(searchField());
  await userEvent.keyboard("studio");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/budget", "studio/copy"]));
  await expect.element(mainList().getByText("2 results")).toBeVisible();
  // A thread's title: the reply waiting under the asks.
  await userEvent.clear(searchField());
  await userEvent.keyboard(`thread ${REPLY_THREAD.id}`);
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual([threadKey(REPLY_THREAD)]));
  expect(marks(mainList())).toEqual([`Thread ${REPLY_THREAD.id}`]);
  // It stacks with the filter; the sidebar still counts every ask.
  await userEvent.clear(searchField());
  await userEvent.keyboard("studio");
  await pickFilter(/^Ops/, "menuitemcheckbox");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/budget"]));
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
  await clearFilter();
  // Nothing found says so rather than inbox zero.
  await userEvent.click(searchField());
  await userEvent.clear(searchField());
  await userEvent.keyboard("zebra");
  await expect.element(page.getByText("Nothing matches your search")).toBeVisible();
  expect(page.getByRole("heading", { name: "Inbox zero" }).query()).toBeNull();
});

it("opens a result with Enter, counts and steps it within the results, and Escape goes back to them, then clears", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await tab(/^Snoozed/).click();
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual(["studio/renewal", "studio/offsite", "studio/invoice"]),
  );
  await userEvent.click(searchField());
  await userEvent.keyboard("in");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/renewal", "studio/invoice"]));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/renewal" }),
  );
  await expect.element(page.getByText("1 of 2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next ask" }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/invoice" }),
  );
  await expect.element(page.getByText("2 of 2", { exact: true })).toBeVisible();

  // Escape from the ask: back to the results, the query kept.
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/renewal", "studio/invoice"]));
  await expect.element(searchField()).toHaveValue("in");
  // Escape in the list: the query clears.
  await vi.waitFor(() =>
    expect(document.activeElement?.closest("[data-inbox-row]")).not.toBeNull(),
  );
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() =>
    expect(rowKeys(mainAsks())).toEqual(["studio/renewal", "studio/offsite", "studio/invoice"]),
  );
  // Escape in the field: the query clears first, then the list takes focus back.
  await userEvent.click(searchField());
  await userEvent.keyboard("in{Escape}");
  await expect.element(searchField()).toHaveValue("");
  await expect.element(searchField()).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() =>
    expect(document.activeElement?.closest("[data-inbox-row]")).not.toBeNull(),
  );
});

const listBottomKey = "{ControlOrMeta>}{ArrowDown}{/ControlOrMeta}";
const listTopKey = "{ControlOrMeta>}{ArrowUp}{/ControlOrMeta}";

/** Asks whose rows are taller drawn than not in a list as narrow as a phone's. */
function boardWithTwoLineAsks() {
  const board = boardWithAsks(60);
  for (const item of board.desks[0]!.items as { ask: string }[]) {
    item.ask = `${item.ask} It needs a second line in a list as narrow as a phone's.`;
  }
  return board;
}

const firstRowInSight = () => {
  const list = mainList().element();
  const { top } = list.getBoundingClientRect();
  const row = [...list.querySelectorAll<HTMLElement>("[data-inbox-row]")].find(
    (entry) => entry.getBoundingClientRect().bottom > top,
  )!;
  return {
    key: row.dataset.inboxKey,
    top: Math.round(row.getBoundingClientRect().top),
    drawn: row.childElementCount > 0,
  };
};

/** A step at a time, as a wheel would, so the rows on the way are drawn. */
async function scrollMainList(to: number) {
  for (let top = 400; top <= to; top += 400) {
    mainList().element().scrollTop = top;
    await vi.waitFor(() => expect(firstRowInSight().drawn).toBe(true));
  }
}

it.each([
  ["tab", 2400],
  ["Space", 4400],
] as const)(
  "comes back from another %s to a narrow list on the row it was left at",
  async (from, to) => {
    await using env = await mountInbox({
      view: "inbox",
      board: boardWithTwoLineAsks(),
      replySeen: true,
    });
    await page.viewport(420, 900);
    onTestFinished(() => page.viewport(1400, 900));
    await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(60));
    await scrollMainList(to);
    const left = firstRowInSight();
    expect(left.key).not.toBe(rowKeys(mainList())[0]);
    if (from === "tab") {
      await act(() => env.router.navigate({ to: "/inbox", search: { inboxTab: "snoozed" } }));
      await expect.element(page.getByText("Nothing is snoozed")).toBeVisible();
      await userEvent.keyboard(openInboxKey);
    } else {
      // The two writes of the sidebar's Space switch, which this narrow window has no dots for.
      const switchTo = (spaceId: string) =>
        act(() => {
          useInboxUiStore.setState({ spaceReturn: { spaceId, waitingFor: null } });
          updateForkSettings({ activeSpaceId: spaceId });
        });
      await switchTo("elsewhere");
      await vi.waitFor(() => expect(document.querySelector("[data-inbox-row]")).toBeNull());
      await switchTo("studio");
    }
    await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(60));
    await vi.waitFor(() => expect(firstRowInSight()).toEqual(left));
  },
);

it("Split: the list a maximized ask covers comes back on the row it was at", async () => {
  await using _env = await mountInbox({
    view: "inbox",
    layout: "split",
    board: boardWithTwoLineAsks(),
    replySeen: true,
  });
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(60));
  await scrollMainList(1600);
  const rows = [...mainList().element().querySelectorAll<HTMLElement>("[data-inbox-row]")];
  rows[rows.findIndex((row) => row.dataset.inboxKey === firstRowInSight().key) + 3]!.click();
  await expect.element(askCard()).toBeVisible();
  const left = firstRowInSight();
  // Until the rows hear where the list is, which is when they are drawn or not.
  const seen = async () => {
    const heard = Promise.withResolvers<void>();
    const observer = new IntersectionObserver(() => heard.resolve(), {
      root: mainList().element(),
      rootMargin: "100% 0px",
    });
    observer.observe(mainList().element().querySelector("[data-inbox-row]")!);
    await heard.promise;
    observer.disconnect();
  };
  await act(() => useInboxUiStore.setState({ splitMaximized: true }));
  await seen();
  await act(() => useInboxUiStore.setState({ splitMaximized: false }));
  await seen();
  await vi.waitFor(() => expect(firstRowInSight()).toEqual(left));
});

it.each([
  { from: "the open panel", closed: false },
  // The list was as wide as the page then, and is narrow enough beside the panel to wrap.
  { from: "the closed panel in a narrow window", closed: true },
])(
  "Split: stepping far behind a panel maximized from $from comes back to the open row, with every row drawn",
  async ({ closed }) => {
    await using env = await mountInbox({
      view: "inbox",
      layout: "split",
      board: boardWithTwoLineAsks(),
      replySeen: true,
    });
    await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(60));
    mainList().element().querySelector<HTMLElement>("[data-inbox-row]")!.click();
    await expect.element(askCard()).toBeVisible();
    if (closed) {
      onTestFinished(() => page.viewport(1400, 900));
      await page.viewport(1200, 900);
      await act(() => env.router.navigate({ to: "/inbox", search: {} }));
      await vi.waitFor(() => expect(askCard().query()).toBeNull());
    }
    await userEvent.keyboard("{ControlOrMeta>}{Alt>}e{/Alt}{/ControlOrMeta}");
    await expect.element(askCard()).toBeVisible();
    await vi.waitFor(() => expect(useInboxUiStore.getState().splitMaximized).toBe(true));
    for (let step = 0; step < 25; step += 1) {
      await page.getByRole("button", { name: "Next ask", exact: true }).click();
    }
    const keys = rowKeys(mainList());
    const openRow = () =>
      mainList().element().querySelector('[data-inbox-row][aria-current="true"]')!;
    await vi.waitFor(() => expect(openRow().getAttribute("data-inbox-key")).toBe(keys[25]));
    await act(() => useInboxUiStore.setState({ splitMaximized: false }));
    await vi.waitFor(() => {
      const list = mainList().element().getBoundingClientRect();
      const inSight = [...mainList().element().querySelectorAll("[data-inbox-row]")].filter(
        (row) => {
          const { top, bottom } = row.getBoundingClientRect();
          return bottom > list.top && top < list.bottom;
        },
      );
      expect(inSight).toContain(openRow());
      expect(inSight.filter((row) => row.childElementCount === 0)).toEqual([]);
    });
  },
);

it("keeps the row ⌘↓ reaches in sight in a narrow list as the taller rows above it are drawn", async () => {
  await using _env = await mountInbox({
    view: "inbox",
    board: boardWithTwoLineAsks(),
    replySeen: true,
  });
  await page.viewport(420, 900);
  onTestFinished(() => page.viewport(1400, 900));
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(60));
  const keys = rowKeys(mainList());
  await vi.waitFor(() => expect(focusedKey()).toBe(keys[0]));
  const list = mainList().element();
  const boxOf = (key: string | undefined) =>
    list.querySelector(`[data-inbox-row][data-inbox-key="${key}"]`)!.getBoundingClientRect();
  const place = boxOf(keys.at(-9)).height;
  await userEvent.keyboard(listBottomKey);
  await vi.waitFor(() => expect(boxOf(keys.at(-9)).height).toBeGreaterThan(place));
  expect(focusedKey()).toBe(keys.at(-1));
  expect(boxOf(keys.at(-1)).bottom).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 1);
  expect(boxOf(keys.at(-1)).top).toBeGreaterThan(list.getBoundingClientRect().top);
});

it("goes to the top and bottom of a long list with ⌘↑ and ⌘↓, within the results from the search field, and leaves an open ask's alone", async () => {
  await using env = await mountInbox({ view: "inbox", board: boardWithAsks(30), replySeen: true });
  const { router } = env;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(30));
  const keys = rowKeys(mainList());
  await vi.waitFor(() => expect(focusedKey()).toBe(keys[0]));
  const list = () => mainList().element();
  const inView = (key: string | undefined) => {
    const row = list().querySelector(`[data-inbox-row][data-inbox-key="${key}"]`);
    const box = list().getBoundingClientRect();
    const rect = row?.getBoundingClientRect();
    return rect !== undefined && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
  };
  expect(inView(keys.at(-1))).toBe(false);
  await userEvent.keyboard(listBottomKey);
  await vi.waitFor(() => expect(focusedKey()).toBe(keys.at(-1)));
  await vi.waitFor(() => expect(inView(keys.at(-1))).toBe(true));
  expect(list().scrollTop).toBeGreaterThan(0);
  // Selected, not opened.
  expect(router.state.location).toMatchObject({ pathname: "/inbox", search: {} });
  await userEvent.keyboard(listTopKey);
  await vi.waitFor(() => expect(focusedKey()).toBe(keys[0]));
  expect(list().scrollTop).toBe(0);
  expect(router.state.location.search).toEqual({});

  // From the search field, over its results only.
  await userEvent.keyboard(searchKey);
  await expect.element(searchField()).toHaveFocus();
  await userEvent.keyboard("number 1");
  const results = keys.filter((key) => /^studio\/a1\d?$/.test(key ?? ""));
  expect(results).toHaveLength(11);
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(results));
  await userEvent.keyboard(listBottomKey);
  await vi.waitFor(() => expect(focusedKey()).toBe(results.at(-1)));
  await userEvent.click(searchField());
  await userEvent.keyboard(listTopKey);
  await vi.waitFor(() => expect(focusedKey()).toBe(results[0]));
  await userEvent.keyboard(listBottomKey);
  await vi.waitFor(() => expect(focusedKey()).toBe(results.at(-1)));
  // Enter opens the row, as after ↑↓.
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: results.at(-1) }),
  );

  // An open ask leaves both to the page: nothing claims them and the ask stays.
  const pressed: KeyboardEvent[] = [];
  const listen = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") pressed.push(event);
  };
  window.addEventListener("keydown", listen, { capture: true });
  onTestFinished(() => window.removeEventListener("keydown", listen, { capture: true }));
  await expect.element(page.getByRole("article", { name: "Ask" })).toBeVisible();
  // Out of the composer, whose editor moves its caret on them.
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard(listBottomKey);
  await userEvent.keyboard(listTopKey);
  await vi.waitFor(() => expect(pressed).toHaveLength(2));
  expect(pressed.map((event) => event.defaultPrevented)).toEqual([false, false]);
  expect(router.state.location.search).toMatchObject({ inboxItem: results.at(-1) });
});

it("advances within the results after an answer, and back to the searched list after the last (r1 #4)", async () => {
  await using env = await mountInbox({ view: "inbox", replySeen: true });
  const { router } = env;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(2));
  await userEvent.keyboard(searchKey);
  await userEvent.keyboard("launch");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/copy"]));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Send it/ })
    .click();
  await vi.waitFor(() =>
    expect(sentBoardAnswers()).toMatchObject([{ text: "Board copy: Send it" }]),
  );
  // Budget isn't a result: the searched list comes back instead, its query showing.
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.search).toEqual({});
  await expect.element(searchField()).toHaveValue("launch");
});

it("keeps each list's search for the session, per Space and per list", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(2));
  await userEvent.keyboard(searchKey);
  await userEvent.keyboard("launch");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/copy"]));
  // Another list has its own.
  await tab(/^Snoozed/).click();
  await vi.waitFor(() => expect(rowKeys(mainAsks())).toHaveLength(3));
  await expect.element(searchField()).toHaveValue("");
  await userEvent.keyboard(searchKey);
  await userEvent.keyboard("pay");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/invoice"]));
  await tab(/^Needs you/).click();
  await expect.element(searchField()).toHaveValue("launch");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual(["studio/copy"]));
  // Another Space has its own.
  await act(() => updateForkSettings({ activeSpaceId: "elsewhere" }));
  await act(() => router.navigate({ to: "/inbox" }));
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
  expect(searchField().query()).toBeNull();
  await act(() => updateForkSettings({ activeSpaceId: "studio" }));
  await act(() => router.navigate({ to: "/inbox" }));
  await expect.element(searchField()).toHaveValue("launch");
  await tab(/^Snoozed/).click();
  await expect.element(searchField()).toHaveValue("pay");
});

it("takes ⌘F to the Inbox list's search over an ask on a thread, and leaves a plain thread's ⌘F to Find", async () => {
  await using env = await mountInbox({ view: "inbox", threadFind: true });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await userEvent.keyboard(searchKey);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await expect.element(searchField()).toHaveFocus();
  expect(document.querySelector("[data-thread-find-bar]")).toBeNull();

  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: OTHER_THREAD.id },
    }),
  );
  await expect.element(page.getByText("Answer 0 for other.", { exact: false })).toBeVisible();
  await userEvent.keyboard(searchKey);
  await vi.waitFor(() =>
    expect(document.activeElement?.closest("[data-thread-find-bar]")).not.toBeNull(),
  );
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`);
});

/** A thread where the rotate ask was answered, then replied to; one turn came before. */
const ANSWERED_THREAD: FakeThread = (() => {
  const thread = threadWithHistory("answered", 2);
  return {
    ...thread,
    items: thread.items.map((item) =>
      item.type === "user_message" && item.messageId === "answered-user-1"
        ? { ...item, text: "Board rotate: Rotate now" }
        : item.type === "assistant_message" && item.messageId === "answered-assistant-1"
          ? { ...item, text: "Rotated the keys.\n\nEvery service restarted cleanly." }
          : item,
    ),
  };
})();

const closedCard = () => page.getByRole("article", { name: "Closed ask" });

function mountClosed(
  threads: ReadonlyArray<FakeThread> = [ANSWERED_THREAD],
  options: Parameters<typeof mountInbox>[0] = {},
) {
  return mountInbox({
    ...options,
    view: "inbox",
    board: BOARD_WITH_DONE,
    threads,
    sentAnswers: {
      "lab/rotate": {
        ...sentAnswer("Rotate the keys?", "Rotate now", "2099-01-01T12:00:00.000Z"),
        threadId: threads[0]!.id,
        messageId: "answered-user-1",
      },
    },
  });
}

async function openClosedAsk(router: ReturnType<typeof getRouter>, name: RegExp) {
  await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "closed" } }));
  await mainRow(name).click();
}

it("opens a closed ask read-only from Recently closed: the answer, what came next, ↑↓ through closed asks, Escape back", async () => {
  await using env = await mountClosed();
  const { router } = env;
  await openClosedAsk(router, /Rotate the keys/);
  expect(router.state.location.search).toEqual({ inboxTab: "closed", inboxClosed: "lab/rotate" });
  const card = closedCard();
  await expect.element(card.getByRole("heading", { name: "Rotate the keys?" })).toBeVisible();
  await expect
    .element(card.getByRole("region", { name: "Your answer" }))
    .toMatchTextContent(/You answered.*Rotate now/);
  // The first lines of the bot's first reply after the answer.
  await expect
    .element(card.getByRole("region", { name: "What happened next" }))
    .toMatchTextContent(/Rotated the keys\.\s*Every service restarted cleanly\./);
  await expect.element(page.getByText("3 of 3", { exact: true })).toBeVisible();
  // Read-only: nothing to answer with.
  expect(card.getByRole("textbox").query()).toBeNull();
  expect(card.getByRole("button", { name: /Rotate now/ }).query()).toBeNull();

  await userEvent.keyboard("{ArrowUp}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxClosed: "studio/hosting" }),
  );
  await expect.element(card.getByRole("heading", { name: "Move hosting?" })).toBeVisible();
  await expect.element(page.getByText("2 of 3", { exact: true })).toBeVisible();
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxClosed: "lab/rotate" }),
  );
  await userEvent.keyboard("{ArrowDown}");
  expect(router.state.location.search).toMatchObject({ inboxClosed: "lab/rotate" });

  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "closed" }));
  await expect.element(mainRow(/Rotate the keys/)).toBeVisible();
});

it("labels an ask the bot closed with no answer, and says when the answer has no reply yet", async () => {
  const unanswered: FakeThread = {
    ...ANSWERED_THREAD,
    items: ANSWERED_THREAD.items.filter((item) => item.id !== "answered-assistant-1"),
  };
  await using env = await mountClosed([unanswered]);
  const { router } = env;
  await openClosedAsk(router, /Pick the logo/);
  const card = closedCard();
  await expect
    .element(card.getByRole("region", { name: "Your answer" }))
    .toMatchTextContent("Closed by the bot");
  expect(card.getByRole("region", { name: "What happened next" }).query()).toBeNull();
  await expect.element(page.getByRole("button", { name: "Open thread" })).toBeVisible();
  expect(page.getByRole("button", { name: "Show in thread" }).query()).toBeNull();
  await openClosedAsk(router, /Rotate the keys/);
  await expect
    .element(card.getByRole("region", { name: "What happened next" }))
    .toMatchTextContent("No reply yet");
});

it("shows a queued answer as edited in its thread, on the card and its row (r2 #4)", async () => {
  const edited: FakeThread = {
    ...ANSWERED_THREAD,
    items: ANSWERED_THREAD.items.map((item) =>
      item.type === "user_message" && item.messageId === "answered-user-1"
        ? { ...item, text: "Board rotate: Not yet" }
        : item,
    ),
  };
  await using env = await mountClosed([edited]);
  const { router } = env;
  await openClosedAsk(router, /Rotate the keys/);
  await expect
    .element(closedCard().getByRole("region", { name: "Your answer" }))
    .toMatchTextContent(/You answered.*Not yet/);
  await vi.waitFor(() => expect(readBoardSentAnswers()["lab/rotate"]?.answer).toBe("Not yet"));
  await userEvent.keyboard("{Escape}");
  await expect.element(mainRow(/Rotate the keys/)).toMatchTextContent("You answered: Not yet");
});

it("keeps a closed ask's long answer whole, line by line, with its images as words", async () => {
  const long: FakeThread = {
    ...ANSWERED_THREAD,
    items: ANSWERED_THREAD.items.map((item) =>
      item.type === "user_message" && item.messageId === "answered-user-1"
        ? { ...item, text: `Board rotate: ${LONG_ANSWER}` }
        : item,
    ),
  };
  await using env = await mountClosed([long]);
  await openClosedAsk(env.router, /Rotate the keys/);
  const answer = closedCard().getByRole("region", { name: "Your answer" });
  await expect.element(answer).toMatchTextContent(/nothing happens \[image\].*8\. The step/s);
  const text = (answer.element() as HTMLElement).innerText;
  expect(text).toContain("nothing happens [image]\n\n1. The step");
  expect(text).toContain("[image] [image]\nand notes.md");
  await userEvent.keyboard("{Escape}");
  const row = mainRow(/Rotate the keys/);
  await expect.element(row).toMatchTextContent(/You answered: short flow: .*\[image\]/);
  expect(row.element().textContent).not.toContain("t3-context");
});

it("shows a closed ask's answer in its thread, scrolled to that message and highlighted", async () => {
  // A cold thread: its history comes after the card opens and the button is pressed.
  let release = () => {};
  const detailHeld = new Promise<void>((resolve) => (release = resolve));
  const cold = { ...ANSWERED_THREAD, id: ThreadId.make("answered-cold"), detailHeld };
  await using env = await mountClosed([cold]);
  const { router } = env;
  await openClosedAsk(router, /Rotate the keys/);
  const next = closedCard().getByRole("region", { name: "What happened next" });
  await expect.element(next).toMatchTextContent("Loading…");
  expect(next.element().textContent).not.toContain("No reply yet");
  await page.getByRole("button", { name: "Show in thread" }).click();
  release();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${cold.id}`),
  );
  expect(router.state.location.hash).toMatch(/^assistant-citation=/);
  await vi.waitFor(() => {
    const source = document.querySelector<HTMLElement>(
      '[data-assistant-citation-source="answered-user-1"]',
    );
    expect(source?.dataset.citationHighlighted).toBe("true");
    expect(source?.textContent).toContain("Board rotate: Rotate now");
  });
});

it("reopens a closed ask by asking its answer's thread to reopen it", async () => {
  await using env = await mountClosed();
  const { router } = env;
  await openClosedAsk(router, /Rotate the keys/);
  await page.getByRole("button", { name: "Reopen" }).click();
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([
      { threadId: ANSWERED_THREAD.id, text: "Board rotate: Reopen" },
    ]),
  );
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "closed" }));
  await expect.element(page.getByText("Asked the bot to reopen it.")).toBeVisible();
});

it("stays on the closed ask stepped to while a Reopen was sending (r1 #15)", async () => {
  await using env = await mountClosed(undefined, {
    holdCommand: (command) => "text" in command && command.text === "Board rotate: Reopen",
  });
  const { router } = env;
  await openClosedAsk(router, /Rotate the keys/);
  await page.getByRole("button", { name: "Reopen" }).click();
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  await userEvent.keyboard("{ArrowUp}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxClosed: "studio/hosting" }),
  );
  await acceptPendingCommand();
  await expect.element(page.getByText("Asked the bot to reopen it.")).toBeVisible();
  expect(router.state.location.search).toEqual({
    inboxTab: "closed",
    inboxClosed: "studio/hosting",
  });
});

it("leaves a closed ask's bare arrows and Escape to the panel beside it, and steps on ⌘⇧[ from anywhere (r1 x1#4)", async () => {
  await using env = await mountClosed();
  const { router } = env;
  await openClosedAsk(router, /Rotate the keys/);
  await expect.element(closedCard()).toBeVisible();
  // Where the right panel sits beside the main column.
  const beside = document.querySelector("[data-inbox-main]")!.parentElement!;
  const panel = beside.appendChild(document.createElement("div"));
  onTestFinished(() => panel.remove());
  panel.tabIndex = 0;
  panel.focus();
  await userEvent.keyboard("{ArrowUp}");
  await userEvent.keyboard("{ArrowDown}");
  await userEvent.keyboard("{Escape}");
  expect(router.state.location.search).toMatchObject({ inboxClosed: "lab/rotate" });
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}[[{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxClosed: "studio/hosting" }),
  );
});

it("keeps Escape and a way back on a closed ask that left Recently closed while open (r1 #17)", async () => {
  const fixture = {
    view: "inbox" as const,
    board: BOARD_WITH_DONE as unknown,
    threads: [ANSWERED_THREAD],
  };
  await using env = await mountInbox(fixture);
  const { router } = env;
  await openClosedAsk(router, /Move hosting/);
  await expect.element(closedCard()).toBeVisible();
  // Its desk reopened it: open again, no longer closed.
  const [studio, ...rest] = BOARD_WITH_DONE.desks;
  const done = studio !== undefined && "done" in studio ? studio.done : [];
  fixture.board = {
    ...BOARD_WITH_DONE,
    desks: [
      {
        ...studio,
        items: [...(studio?.items ?? []), { id: "hosting", type: "decide", ask: "Move hosting?" }],
        done: done.filter((entry) => entry.id !== "hosting"),
      },
      ...rest,
    ],
  };
  await refreshBoard();
  await expect.element(page.getByText("This ask is no longer in Recently closed.")).toBeVisible();
  expect(router.state.location.search).toMatchObject({ inboxClosed: "studio/hosting" });
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "closed" }));

  await act(() =>
    router.navigate({ to: "/inbox", search: { inboxTab: "closed", inboxClosed: "lab/gone" } }),
  );
  await page.getByRole("button", { name: "Back to Recently closed" }).click();
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "closed" }));
});

it("brings a Space back on the closed ask it had open (r1 #14)", async () => {
  await using env = await mountClosed();
  const { router } = env;
  await openClosedAsk(router, /Move hosting/);
  await expect.element(closedCard()).toBeVisible();
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("studio"));
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxTab: "closed",
      inboxClosed: "studio/hosting",
    }),
  );
  await expect.element(closedCard().getByRole("heading", { name: "Move hosting?" })).toBeVisible();
});

const REQUEST_AT = DateTime.makeUnsafe("2026-03-17T19:13:00.000Z");
/** A thread waiting on a secret only the user can enter: its card and its shell's request. */
function threadAskingForSecret(name: string, label: string, extra: Partial<FakeThread> = {}) {
  const thread = threadWithHistory(name, 1);
  const id = `${name}-secret`;
  return {
    ...thread,
    ...extra,
    items: [
      ...thread.items,
      {
        id: TurnItemId.make(id),
        threadId: thread.id,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "waiting",
        title: null,
        startedAt: REQUEST_AT,
        completedAt: null,
        updatedAt: REQUEST_AT,
        type: "secret_request",
        label,
        reason: "To deploy the fix.",
        secretStatus: "pending",
      },
    ],
    runtimeRequests: [
      {
        id: RuntimeRequestId.make(id),
        nodeId: NodeId.make(`${name}-node`),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: REQUEST_AT,
        resolvedAt: null,
      },
    ],
    pendingRuntimeRequest: {
      id: RuntimeRequestId.make(id),
      kind: "user_input",
      createdAt: REQUEST_AT,
      userOnly: true,
    },
  } satisfies FakeThread;
}
/** A thread waiting on the user's approval of a command. */
const threadAskingApproval = (name: string, extra: Partial<FakeThread> = {}): FakeThread => ({
  ...threadWithHistory(name, 1),
  ...extra,
  pendingRuntimeRequest: {
    id: RuntimeRequestId.make(`${name}-approval`),
    kind: "command",
    createdAt: REQUEST_AT,
  },
});
/** A thread request's row key: its thread's, then the request's own. */
const requestKey = (thread: FakeThread) =>
  `${threadKey(thread)}:${thread.pendingRuntimeRequest!.id}`;
const requestRow = (thread: FakeThread) =>
  document.querySelector<HTMLElement>(
    `[data-inbox-request][data-inbox-key^="${threadKey(thread)}:"]`,
  );

/** A thread whose pending approval offers Allow once before Deny, as Kiro's and Antigravity's do. */
function threadWithApprovalCard(name: string, extra: Partial<FakeThread> = {}): FakeThread {
  const thread = threadAskingApproval(name, extra);
  const requestId = thread.pendingRuntimeRequest!.id;
  const nodeId = NodeId.make(`${name}-node`);
  return {
    ...thread,
    items: [
      ...thread.items,
      {
        id: TurnItemId.make(`turn-item:runtime-request:${requestId}`),
        threadId: thread.id,
        runId: null,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "waiting",
        title: null,
        startedAt: REQUEST_AT,
        completedAt: null,
        updatedAt: REQUEST_AT,
        type: "approval_request",
        requestId,
        requestKind: "command",
        prompt: "Run the migration",
        options: [
          { decision: "accept", label: "Allow once" },
          { decision: "decline", label: "Deny" },
        ],
      },
    ],
    runtimeRequests: [
      {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        responseCapability: { type: "live", providerSessionId: ProviderSessionId.make("session") },
        createdAt: REQUEST_AT,
        resolvedAt: null,
      },
    ],
  };
}
const approvalCard = () =>
  document.querySelector<HTMLElement>('[role="group"][data-v2-item-type="approval_request"]');
const runtimeResponses = () =>
  dispatchedCommands().filter((command) => command.type === "runtime-request.respond");
/** Presses Enter as a held key does: down, a repeat while held, up. */
const pressEnter = (type: "keyDown" | "keyUp", autoRepeat = false) =>
  cdp().send("Input.dispatchKeyEvent", {
    type,
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
    autoRepeat,
    ...(type === "keyDown" ? { text: "\r" } : {}),
  });

it("opens an approval to its card, never its Allow once, so holding Enter on the row decides nothing (x1 #1)", async () => {
  const approving = threadWithApprovalCard("allow-first", { title: "Migrate" });
  await using env = await mountInbox({ view: "inbox", threads: [approving] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(approving)).not.toBeNull());
  requestRow(approving)!.focus();
  await pressEnter("keyDown");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRequest: requestKey(approving) }),
  );
  await vi.waitFor(() => expect(approvalCard()).not.toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(approvalCard()));
  await pressEnter("keyDown", true);
  await pressEnter("keyUp");
  await expect.element(page.getByRole("button", { name: "Allow once" })).toBeVisible();
  expect(runtimeResponses()).toEqual([]);
});

it("leaves focus in the composer when the request's card arrives after typing began (x1 #1)", async () => {
  let release = () => {};
  const detailHeld = new Promise<void>((resolve) => (release = resolve));
  const approving = threadWithApprovalCard("allow-late", { title: "Migrate later", detailHeld });
  await using env = await mountInbox({ view: "inbox", threads: [approving] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(approving)).not.toBeNull());
  requestRow(approving)!.click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRequest: requestKey(approving) }),
  );
  await userEvent.click(itemEditor());
  await userEvent.keyboard("why ");
  release();
  await vi.waitFor(() => expect(approvalCard()).not.toBeNull(), { timeout: 5000 });
  await userEvent.keyboard("now");
  await expect.element(itemEditor()).toHaveTextContent("why now");
  expect(itemEditor().element().contains(document.activeElement)).toBe(true);
  expect(runtimeResponses()).toEqual([]);
});

/** A plan-mode thread whose proposed plan, headed `heading`, waits on the user's review. */
function threadPlanning(name: string, heading: string, extra: Partial<FakeThread> = {}) {
  const thread = threadWithHistory(name, 1);
  const planId = PlanId.make(`${name}-plan`);
  const nodeId = NodeId.make(`${name}-plan-node`);
  const markdown = `# ${heading}\n\nVerify the data first.`;
  const items = extra.items ?? thread.items;
  return {
    ...thread,
    ...extra,
    interactionMode: "plan",
    items: [
      ...items,
      {
        id: TurnItemId.make(`${name}-plan-item`),
        threadId: thread.id,
        runId: thread.runs[0]!.id,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 5,
        status: "completed",
        title: null,
        startedAt: REQUEST_AT,
        completedAt: REQUEST_AT,
        updatedAt: REQUEST_AT,
        type: "proposed_plan",
        planId,
        markdown,
        streaming: false,
      },
    ],
    plans: [
      {
        id: planId,
        threadId: thread.id,
        runId: thread.runs[0]!.id,
        nodeId,
        status: "active",
        kind: "proposed_plan",
        markdown,
      },
    ],
  } satisfies FakeThread;
}

it("lists a plan by its heading and opens it to the plan's card, past an older answered approval (x1 #2, r1 #7)", async () => {
  const plan = threadPlanning("planning", "Move billing", { title: "Billing move" });
  // An approval answered before the plan: its row stays in the timeline, its request resolved.
  const approved = threadWithApprovalCard("planning-after");
  const planAfterApproval = threadPlanning("planning-after", "Move invoices", {
    title: "Invoice move",
    items: approved.items.map((item) =>
      item.type === "approval_request" ? { ...item, status: "completed" as const } : item,
    ),
    runtimeRequests: approved.runtimeRequests!.map((request) => ({
      ...request,
      status: "resolved" as const,
      resolvedAt: REQUEST_AT,
      decision: "accept" as const,
    })),
  });
  await using env = await mountInbox({ view: "inbox", threads: [plan, planAfterApproval] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(plan)).not.toBeNull());
  await expect
    .element(page.elementLocator(requestRow(plan)!))
    .toMatchTextContent(/Billing move.*Move billing.*Has a plan to review/);
  await userEvent.keyboard(searchKey);
  await insertText("move invoices");
  await vi.waitFor(() =>
    expect(rowKeys(mainList())).toEqual([requestRow(planAfterApproval)?.dataset.inboxKey]),
  );
  await userEvent.keyboard("{Escape}");
  await userEvent.keyboard("{Escape}");

  for (const thread of [plan, planAfterApproval]) {
    await act(() => router.navigate({ to: "/inbox" }));
    await vi.waitFor(() => expect(requestRow(thread)).not.toBeNull());
    requestRow(thread)!.click();
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`),
    );
    await expect.element(page.getByRole("button", { name: "Plan actions" })).toBeVisible();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(document.querySelector('[data-proposed-plan="active"]')),
    );
  }
});

/** ASKING_THREAD with its shell waiting on its provider question. */
const threadAskingQuestion = (extra: Partial<FakeThread> = {}): FakeThread => ({
  ...ASKING_THREAD,
  ...extra,
  pendingRuntimeRequest: {
    id: RuntimeRequestId.make("asking-question"),
    kind: "user_input",
    createdAt: REQUEST_AT,
  },
});

it("leaves a provider question opened from Needs you its digits, with Open Ask on plain digits (r1 #11)", async () => {
  const asking = threadAskingQuestion();
  await using env = await mountInbox({
    view: "inbox",
    threads: [asking],
    inboxShortcuts: { jumpToAsk: "1", answer: "" },
  });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
  requestRow(asking)!.click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${asking.id}`),
  );
  await vi.waitFor(() =>
    expect(document.querySelector("[data-pending-user-input-toggle]")).not.toBeNull(),
  );
  document.querySelector<HTMLElement>("[data-pending-user-input-toggle]")!.focus();
  await userEvent.keyboard("1");
  await expect
    .element(page.getByRole("button", { name: /East/ }).first())
    .toHaveAttribute("aria-pressed", "true");
  expect(router.state.location.search.inboxItem).toBeUndefined();
});

const LATER_AT = DateTime.makeUnsafe("2026-03-17T19:20:00.000Z");
const ASKED_QUESTION = ASKING_THREAD.items.find((item) => item.type === "user_input_request")!;
const ASKED_REQUEST = ASKING_THREAD.runtimeRequests![0]!;
/** The request whose card holds focus, by its id. */
const revealedRequest = () =>
  (document.activeElement as HTMLElement | null)
    ?.closest("[data-request-id]")
    ?.getAttribute("data-request-id") ?? null;
/** The request the composer's question panel answers. */
const composerQuestion = () =>
  document.querySelector("[data-pending-user-input-toggle]")?.getAttribute("data-request-id") ??
  null;
const waitingBar = () => page.getByRole("region", { name: "Waiting on you" });
const statusPill = () => document.querySelector<HTMLElement>("[data-status-pill]");
const pillCount = () => statusPill()?.querySelector("[data-pill-count]")?.textContent;

it("leaves a provider question opened from Needs you its digits, with Next Ask on a plain digit (xc#6)", async () => {
  const asking = threadAskingQuestion();
  await using env = await mountInbox({
    view: "inbox",
    threads: [asking],
    inboxShortcuts: { next: "1", answer: "" },
  });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
  requestRow(asking)!.click();
  await vi.waitFor(() =>
    expect(document.querySelector("[data-pending-user-input-toggle]")).not.toBeNull(),
  );
  document.querySelector<HTMLElement>("[data-pending-user-input-toggle]")!.focus();
  await userEvent.keyboard("1");
  await expect
    .element(page.getByRole("button", { name: /East/ }).first())
    .toHaveAttribute("aria-pressed", "true");
  expect(router.state.location.search).toMatchObject({ inboxRequest: requestKey(asking) });
});

it("names a thread's oldest pending request, never a later one its shell names, with how many more wait (r1 #4, 8d 1)", async () => {
  // A secret asked after a question still open: the shell names the secret.
  const vault = threadAskingForSecret("vault-asking", "Deploy token", { title: "Ship the fix" });
  const secretAfterQuestion: FakeThread = {
    ...vault,
    items: [...vault.items, { ...ASKED_QUESTION, threadId: vault.id, ordinal: 1 }],
    runtimeRequests: [
      ASKED_REQUEST,
      ...vault.runtimeRequests.map((request) => ({ ...request, createdAt: LATER_AT })),
    ],
    pendingRuntimeRequest: { ...vault.pendingRuntimeRequest, createdAt: LATER_AT },
  };
  await using env = await mountInbox({ view: "inbox", threads: [secretAfterQuestion] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(secretAfterQuestion)).not.toBeNull());
  await expect
    .element(page.elementLocator(requestRow(secretAfterQuestion)!))
    .toMatchTextContent(/\+1 more.*Which region first\?.*Has a question/);
  requestRow(secretAfterQuestion)!.click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      inboxRequest: `${threadKey(secretAfterQuestion)}:asking-question`,
    }),
  );
  await expect
    .element(waitingBar())
    .toMatchTextContent(/Has a question\s*Which region first\?\s*\+1 more/);
  await vi.waitFor(() => expect(revealedRequest()).toBe("asking-question"));
  expect(composerQuestion()).toBe("asking-question");
});

/** ASKING_THREAD asking a second question after its first, which its shell names. */
function threadAskingTwice(): FakeThread {
  const late = RuntimeRequestId.make("asking-later");
  const asking = threadAskingQuestion({
    title: "Pick regions",
    items: [
      ...ASKING_THREAD.items,
      {
        ...ASKED_QUESTION,
        id: TurnItemId.make(`turn-item:runtime-request:${late}`),
        requestId: late,
        ordinal: 3,
        startedAt: LATER_AT,
        completedAt: LATER_AT,
        updatedAt: LATER_AT,
        questions: [
          { ...ASKED_QUESTION.questions[0]!, id: "last", question: "Which region last?" },
        ],
      },
    ],
    runtimeRequests: [ASKED_REQUEST, { ...ASKED_REQUEST, id: late, createdAt: LATER_AT }],
  });
  return {
    ...asking,
    pendingRuntimeRequest: { id: late, kind: "user_input", createdAt: LATER_AT, blocking: false },
  };
}

/** The thread with its first question answered: its runtime request resolved. */
const answeredFirst = (thread: FakeThread): FakeThread => ({
  ...thread,
  runtimeRequests: thread.runtimeRequests!.map((request) =>
    request.id === ASKED_REQUEST.id
      ? { ...request, status: "resolved" as const, resolvedAt: LATER_AT }
      : request,
  ),
});

it("names the older of two pending questions in its row, bar and composer, and answering it opens the newer on the same thread (8d 1, xc#1)", async () => {
  const asking = threadAskingTwice();
  await using env = await mountInbox({ view: "inbox", threads: [asking] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
  await expect
    .element(page.elementLocator(requestRow(asking)!))
    .toMatchTextContent(/Pick regions.*\+1 more.*Which region first\?.*Has a question/);
  requestRow(asking)!.click();
  await expect
    .element(waitingBar())
    .toMatchTextContent(/Has a question\s*Which region first\?\s*\+1 more/);
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-question"));
  await vi.waitFor(() => expect(revealedRequest()).toBe("asking-question"));
  await page.getByRole("button", { name: /East/ }).first().click();
  await vi.waitFor(() =>
    expect(runtimeResponses().map((command) => command.requestId)).toEqual(["asking-question"]),
  );

  updateFakeThread(answeredFirst(asking), { detail: true });
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      inboxRequest: `${threadKey(asking)}:asking-later`,
    }),
  );
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${asking.id}`);
  await expect.element(waitingBar()).toMatchTextContent(/Has a question\s*Which region last\?/);
  expect(waitingBar().element().textContent).not.toMatch(/more/);
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-later"));
});

it("drops a second answer key made as the same thread's next question opens", async () => {
  const asking = threadAskingTwice();
  await using env = await mountInbox({ view: "inbox", threads: [asking] });
  void env;
  await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
  requestRow(asking)!.click();
  await vi.waitFor(() => expect(revealedRequest()).toBe("asking-question"));
  await userEvent.keyboard("1");
  await vi.waitFor(() =>
    expect(runtimeResponses().map((command) => command.requestId)).toEqual(["asking-question"]),
  );

  updateFakeThread(answeredFirst(asking), { detail: true });
  await vi.waitFor(() => expect(revealedRequest()).toBe("asking-later"), { interval: 10 });
  await act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "1", code: "Digit1", bubbles: true, cancelable: true }),
    );
  });
  // A pick shows at once and goes out a moment later, unless another replaces it.
  await expect
    .element(page.getByRole("button", { name: /East/ }).first())
    .toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: /West/ }).first().click();
  await expect
    .poll(() =>
      runtimeResponses().map((command) => [
        command.requestId,
        /west/i.test(JSON.stringify(command)) ? "West" : "East",
      ]),
    )
    .toEqual([
      ["asking-question", "East"],
      ["asking-later", "West"],
    ]);
});

it("opens a thread's oldest pending question and answers it, though an official server's shell names only the newer (closing xc#1)", async () => {
  const asking: FakeThread = { ...threadAskingTwice(), officialShell: true };
  await using env = await mountInbox({ view: "inbox", threads: [asking] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
  expect(requestRow(asking)!.dataset.inboxKey).toBe(`${threadKey(asking)}:asking-later`);
  requestRow(asking)!.click();
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-question"));
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      inboxRequest: `${threadKey(asking)}:asking-question`,
    }),
  );
  await expect
    .element(waitingBar())
    .toMatchTextContent(/Has a question\s*Which region first\?\s*\+1 more/);
  await vi.waitFor(() => expect(revealedRequest()).toBe("asking-question"));
  await page.getByRole("button", { name: /East/ }).first().click();
  await vi.waitFor(() =>
    expect(runtimeResponses().map((command) => command.requestId)).toEqual(["asking-question"]),
  );

  updateFakeThread(answeredFirst(asking), { detail: true });
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      inboxRequest: `${threadKey(asking)}:asking-later`,
    }),
  );
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-later"));
  await vi.waitFor(() => expect(revealedRequest()).toBe("asking-later"));
});

it("keeps a thread's question in its composer on an old request link once Inbox mode is off (closing xc#7)", async () => {
  const asking = threadAskingQuestion();
  await using env = await mountInbox({ view: "inbox", threads: [asking] });
  await act(() => updateForkSettings({ boardEnabled: false }));
  await act(() =>
    env.router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: asking.id },
      search: { inboxRequest: `${threadKey(asking)}:answered-elsewhere` },
    }),
  );
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-question"));
  expect(document.querySelector("[data-inbox-request-bar]")).toBeNull();
});

it.each([
  { server: "the fork's", officialShell: false },
  { server: "an official", officialShell: true },
])(
  "keeps a pending question in front when the same thread asks for an approval, then opens the approval once the question is answered, on $server server (8d 1, xc#2, closing xc#1)",
  async ({ officialShell }) => {
    const asking = threadAskingQuestion({ title: "Pick regions", officialShell });
    const approving = threadWithApprovalCard("asking");
    const approvalItem = approving.items.at(-1)!;
    const approvalRequest = approving.runtimeRequests![0]!;
    const both: FakeThread = {
      ...asking,
      items: [
        ...asking.items,
        { ...approvalItem, ordinal: 4, startedAt: LATER_AT, updatedAt: LATER_AT },
      ],
      runtimeRequests: [...asking.runtimeRequests!, { ...approvalRequest, createdAt: LATER_AT }],
      // The shell names an approval ahead of a question.
      pendingRuntimeRequest: { id: approvalRequest.id, kind: "command", createdAt: LATER_AT },
    };
    await using env = await mountInbox({ view: "inbox", threads: [asking] });
    const { router } = env;
    const questionKey = `${threadKey(asking)}:asking-question`;
    await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
    requestRow(asking)!.click();
    await vi.waitFor(() => expect(revealedRequest()).toBe("asking-question"));

    updateFakeThread(both, { detail: true });
    await vi.waitFor(() => expect(pillCount()).toBe("1/2"));
    expect(approvalCard()).toBeNull();
    await expect
      .element(waitingBar())
      .toMatchTextContent(/Has a question\s*Which region first\?\s*\+1 more/);
    expect(router.state.location.search).toMatchObject({ inboxRequest: questionKey });
    expect(revealedRequest()).toBe("asking-question");
    expect(composerQuestion()).toBe("asking-question");

    await page.getByRole("button", { name: /East/ }).first().click();
    await vi.waitFor(() =>
      expect(runtimeResponses().map((command) => command.requestId)).toEqual(["asking-question"]),
    );
    updateFakeThread(
      {
        ...answeredFirst(both),
        pendingRuntimeRequest: { id: approvalRequest.id, kind: "command", createdAt: LATER_AT },
      },
      { detail: true },
    );
    await vi.waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        inboxRequest: `${threadKey(asking)}:${approvalRequest.id}`,
      }),
    );
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${asking.id}`);
    await expect.element(waitingBar()).toMatchTextContent(/Needs approval\s*Run the migration/);
    await vi.waitFor(() => expect(document.activeElement).toBe(approvalCard()));
  },
);

/** `name`'s approval card, then a second one asked later ("Install the tool"), which its shell names. */
function threadWithTwoApprovals(name: string, extra: Partial<FakeThread> = {}): FakeThread {
  const first = threadWithApprovalCard(name, extra);
  const request = first.runtimeRequests![0]!;
  const id = RuntimeRequestId.make(`${name}-second`);
  const nodeId = NodeId.make(`${name}-second-node`);
  return {
    ...first,
    items: [
      ...first.items,
      {
        ...first.items.at(-1)!,
        ordinal: 3,
        nodeId,
        id: TurnItemId.make(`turn-item:runtime-request:${id}`),
        requestId: id,
        prompt: "Install the tool",
        startedAt: LATER_AT,
        updatedAt: LATER_AT,
      } as OrchestrationV2TurnItem,
    ],
    runtimeRequests: [request, { ...request, id, nodeId, createdAt: LATER_AT }],
    pendingRuntimeRequest: { id, kind: "command", createdAt: LATER_AT },
  };
}

it("moves a thread's row to its next request once the oldest resolves elsewhere, though its shell names the same one, reading no request history (r1 #3, #4, #19, x1 #2)", async () => {
  const both = threadWithTwoApprovals("remote", { title: "Thread remote", working: "waiting" });
  const first = both.runtimeRequests![0]!;
  // The shell alone names the queue: no read of the thread's request history, which may fail.
  let historyReads = 0;
  using _reads = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
    (input: { readonly fields?: ReadonlyArray<string> }) => {
      if (input.fields?.includes("runtimeRequests") === true) {
        historyReads += 1;
        return Effect.fail(
          new OrchestrationV2GetThreadProjectionError({
            threadId: both.id,
            message: "Failed to load the request history",
          }),
        );
      }
      return Effect.succeed(projectionOf(both));
    },
  );
  await using _env = await mountInbox({ view: "inbox", threads: [both] });
  await vi.waitFor(() => expect(requestRow(both)).not.toBeNull());
  await expect
    .element(page.elementLocator(requestRow(both)!))
    .toMatchTextContent(/\+1 more.*Run the migration.*Needs approval/);
  // Allowed on another client: the card and request resolve in place, the shell still names the second.
  updateFakeThread({
    ...both,
    items: both.items.map((item) =>
      item.type === "approval_request" && item.requestId === first.id
        ? { ...item, status: "completed", completedAt: LATER_AT }
        : item,
    ),
    runtimeRequests: [
      { ...first, status: "resolved", resolvedAt: LATER_AT, decision: "accept" },
      both.runtimeRequests![1]!,
    ],
  });
  await vi.waitFor(() =>
    expect(requestRow(both)?.dataset.inboxKey).toBe(`${threadKey(both)}:remote-second`),
  );
  await expect
    .element(page.elementLocator(requestRow(both)!))
    .toMatchTextContent(/Install the tool.*Needs approval/);
  expect(requestRow(both)!.textContent).not.toMatch(/more/);
  expect(historyReads).toBe(0);
});

it.each([
  { server: "the fork's", officialShell: false },
  { server: "an official", officialShell: true },
])(
  "keeps a pending secret card in front when the same thread asks for an approval, on $server server (r1 #2, closing xc#1)",
  async ({ officialShell }) => {
    // As the server records a secret: a waiting card only, with no runtime request beside it.
    // Its agent waits in the run.
    const asked = threadAskingForSecret("vault-first", "Deploy token", { title: "Ship the fix" });
    const run = { ...asked.runs[0]!, status: "waiting" as const, completedAt: null };
    const secret: FakeThread = {
      ...asked,
      runs: [run],
      working: "waiting",
      items: asked.items.map((item) =>
        item.type === "secret_request" ? { ...item, runId: run.id } : item,
      ),
      runtimeRequests: [],
      officialShell,
    };
    const approving = threadWithApprovalCard("vault-first");
    const both: FakeThread = {
      ...secret,
      items: [
        ...secret.items,
        { ...approving.items.at(-1)!, ordinal: 3, startedAt: LATER_AT, updatedAt: LATER_AT },
      ],
      runtimeRequests: [{ ...approving.runtimeRequests![0]!, createdAt: LATER_AT }],
      pendingRuntimeRequest: {
        id: approving.runtimeRequests![0]!.id,
        kind: "command",
        createdAt: LATER_AT,
      },
    };
    await using env = await mountInbox({ view: "inbox", threads: [secret] });
    const { router } = env;
    const secretCard = () => document.querySelector('form[data-v2-item-type="secret_request"]');
    await vi.waitFor(() => expect(requestRow(secret)).not.toBeNull());
    requestRow(secret)!.click();
    await vi.waitFor(() => expect(secretCard()?.contains(document.activeElement)).toBe(true));

    updateFakeThread(both, { detail: true });
    await vi.waitFor(() => expect(pillCount()).toBe("1/2"));
    expect(approvalCard()).toBeNull();
    await expect
      .element(waitingBar())
      .toMatchTextContent(/Asking for a secret\s*Deploy token\s*\+1 more/);
    expect(router.state.location.search).toMatchObject({ inboxRequest: requestKey(secret) });
    expect(secretCard()?.contains(document.activeElement)).toBe(true);
    expect(runtimeResponses()).toEqual([]);
  },
);

it("copies an ask's ID from its ••• menu, and ends a thread request's header path with its kind", async () => {
  const secret = threadAskingForSecret("vault-path", "Deploy token", { title: "Ship the fix" });
  // As a server's shell reads it: a link card looks like a secret until the card is read.
  const asked = threadAskingForSecret("link-path", "", { title: "Join the build box" });
  const link: FakeThread = {
    ...asked,
    officialShell: true,
    items: asked.items.map((item) =>
      item.type === "secret_request"
        ? {
            id: item.id,
            threadId: item.threadId,
            runId: null,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: item.ordinal,
            status: "waiting",
            title: null,
            startedAt: item.startedAt,
            completedAt: null,
            updatedAt: item.updatedAt,
            type: "link_request",
            reason: "To run the build there.",
            label: "build box",
            linkStatus: "pending",
          }
        : item,
    ),
  };
  await using env = await mountInbox({ view: "inbox", threads: [secret, link] });
  const { router } = env;
  const path = page.getByRole("navigation", { name: "Thread breadcrumb" });
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  // An ask's ID stays out of the path: ••• copies it.
  expect(path.element().querySelector("[data-inbox-path-segment]")).toBeNull();
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Copy ID" }).click();
  expect(write).toHaveBeenCalledWith("budget");

  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(requestRow(secret)).not.toBeNull());
  requestRow(secret)!.click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRequest: requestKey(secret) }),
  );
  await vi.waitFor(() =>
    expect(path.element().textContent).toMatch(/Ship the fix\/Secret request$/),
  );
  expect(path.element().querySelector("[data-inbox-path-segment] button")).toBeNull();

  // Its field takes focus once the card shows, and Escape in a field stays there.
  await vi.waitFor(() =>
    expect(
      document
        .querySelector('form[data-v2-item-type="secret_request"]')
        ?.contains(document.activeElement),
    ).toBe(true),
  );
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(requestRow(link)).not.toBeNull());
  requestRow(link)!.click();
  await vi.waitFor(() =>
    expect(path.element().textContent).toMatch(/Join the build box\/Link request$/),
  );
});

it("declines only the shown approval when a typed message redirects from an Inbox request, leaving the next one pending (r1 #1)", async () => {
  const both = threadWithTwoApprovals("redirect", { working: "waiting" });
  await using env = await mountInbox({ view: "inbox", threads: [both] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(both)).not.toBeNull());
  requestRow(both)!.click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      inboxRequest: `${threadKey(both)}:redirect-approval`,
    }),
  );
  await userEvent.click(itemEditor());
  await insertText("Skip the migration");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(true),
  );
  expect(
    runtimeResponses().map((command) => [command.requestId, command.decision] as const),
  ).toEqual([["redirect-approval", "decline"]]);
});

it("leaves a side chat's own question in its composer while the Inbox shows another thread's request (r1 #5, x1 #3)", async () => {
  const host = threadWithApprovalCard("side-host", { working: "waiting" });
  const asking = threadAskingQuestion({ sideChatOf: host.id });
  await using env = await mountInbox({ view: "inbox", threads: [host, asking] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(host)).not.toBeNull());
  requestRow(host)!.click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRequest: requestKey(host) }),
  );
  await act(() =>
    useRightPanelStore.getState().openThread(scopeThreadRef(ENVIRONMENT_ID, host.id), asking.id),
  );
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-question"));
});

it("opens the same thread's next question after an answer while a search hides it (r1 #6)", async () => {
  const asking = threadAskingTwice();
  await using env = await mountInbox({ view: "inbox", threads: [asking] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
  await userEvent.keyboard(searchKey);
  await insertText("region first");
  await vi.waitFor(() =>
    expect(rowKeys(mainList())).toEqual([requestRow(asking)?.dataset.inboxKey]),
  );
  requestRow(asking)!.click();
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-question"));
  await page.getByRole("button", { name: /East/ }).first().click();
  await vi.waitFor(() =>
    expect(runtimeResponses().map((command) => command.requestId)).toEqual(["asking-question"]),
  );
  updateFakeThread(answeredFirst(asking), { detail: true });
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      inboxRequest: `${threadKey(asking)}:asking-later`,
    }),
  );
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${asking.id}`);
});

it("titles a provider question by its own words whatever id its provider gave the card, and search finds it (r1 #5)", async () => {
  const asking = threadAskingQuestion({
    title: "Pick regions",
    items: ASKING_THREAD.items.map((item) =>
      item.type === "user_input_request"
        ? { ...item, id: TurnItemId.make("turn-item:provider:codex:native-item:call_one") }
        : item,
    ),
  });
  await using _env = await mountInbox({ view: "inbox", threads: [asking] });
  await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
  await expect
    .element(page.elementLocator(requestRow(asking)!))
    .toMatchTextContent(/Pick regions.*Which region first\?.*Has a question/);
  await userEvent.keyboard(searchKey);
  await insertText("which region first");
  await vi.waitFor(() =>
    expect(rowKeys(mainList())).toEqual([requestRow(asking)?.dataset.inboxKey]),
  );
});

it("reads a request's card again when its first read found none, on the next visit to Needs you (r1 #6)", async () => {
  const secret = threadAskingForSecret("vault-late", "Deploy API key", { title: "Ship the API" });
  // The card's item lands only after the request shows.
  let saved = false;
  let reads = 0;
  using _reads = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.getTurnItem,
    (input: { readonly itemId: TurnItemId }) => {
      reads += 1;
      return Effect.succeed({
        item: saved ? (secret.items.find((item) => item.id === input.itemId) ?? null) : null,
      });
    },
  );
  await using _env = await mountInbox({ view: "inbox", threads: [secret] });
  await vi.waitFor(() => expect(requestRow(secret)).not.toBeNull());
  await vi.waitFor(() => expect(reads).toBeGreaterThan(0));
  expect(requestRow(secret)!.textContent).not.toContain("Deploy API key");
  saved = true;
  await tab(/^Running/).click();
  await tab(/^Needs you/).click();
  await vi.waitFor(() => expect(requestRow(secret)).not.toBeNull());
  await expect
    .element(page.elementLocator(requestRow(secret)!))
    .toMatchTextContent(/Ship the API.*Deploy API key.*Asking for a secret/);
});

it("shows a request's card title as soon as its item lands mid-run, searchable without revisiting Needs you (xc#5)", async () => {
  const full = threadWithApprovalCard("arrives", { title: "Thread arrives", working: "waiting" });
  // The request shows before its card's item, which lands while the run waits.
  await using _env = await mountInbox({
    view: "inbox",
    threads: [{ ...full, items: full.items.slice(0, -1) }],
  });
  await vi.waitFor(() => expect(requestRow(full)).not.toBeNull());
  expect(requestRow(full)!.textContent).not.toContain("Run the migration");
  updateFakeThread(full);
  await expect
    .element(page.elementLocator(requestRow(full)!))
    .toMatchTextContent(/Thread arrives.*Run the migration.*Needs approval/);
  await userEvent.keyboard(searchKey);
  await insertText("run the migration");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual([requestKey(full)]));
});

it("lists a thread waiting on a secret in Needs you without an ask, opens it to its card, and moves on once it's entered", async () => {
  const secret = threadAskingForSecret("vault", "Deploy token", { title: "Ship the fix" });
  await using env = await mountInbox({ view: "inbox", threads: [secret] });
  const { router } = env;
  // Its own row among the asks, counted with them: the thread, what it asks for, the card's title.
  await vi.waitFor(() => expect(requestRow(secret)).not.toBeNull());
  await expect
    .element(page.elementLocator(requestRow(secret)!))
    .toMatchTextContent(/Ship the fix.*Deploy token.*Asking for a secret/);
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(3));
  // Search finds it by the card's title as well as the thread's.
  await userEvent.keyboard(searchKey);
  await insertText("deploy token");
  await vi.waitFor(() => expect(rowKeys(mainList())).toEqual([requestKey(secret)]));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(requestRow(secret)).not.toBeNull());

  // Opening it shows the thread in the Inbox's flow with its card in front.
  requestRow(secret)!.click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${secret.id}`);
    expect(router.state.location.search).toMatchObject({ inboxRequest: requestKey(secret) });
  });
  const bar = page.getByRole("region", { name: "Waiting on you" });
  await expect.element(bar).toMatchTextContent(/Asking for a secret\s*Deploy token/);
  // Its place among Needs you's rows, its replies too, as an open ask shows it.
  await expect.element(bar).toMatchTextContent(/1 of 4/);
  const card = () => document.querySelector('form[data-v2-item-type="secret_request"]');
  await vi.waitFor(() => expect(card()?.contains(document.activeElement)).toBe(true));
  // Escape goes back to Needs you's list.
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));

  // Entered anywhere, it leaves the list, and the Inbox opens Needs you's next row.
  requestRow(secret)!.click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRequest: requestKey(secret) }),
  );
  await expect.element(bar).toMatchTextContent(/Deploy token/);
  updateFakeThread({ ...secret, pendingRuntimeRequest: null });
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
  await vi.waitFor(() => {
    expect(router.state.location.search.inboxRequest).toBeUndefined();
    expect(router.state.location.search.inboxItem).toMatch(/^studio\//);
  });
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
});

it("never brings back a resolved request on Back, nor opens the next row it once had (x1 #3, r1 #8)", async () => {
  const first = threadAskingForSecret("back-first", "First token", { title: "First" });
  const second = threadAskingForSecret("back-second", "Second token", { title: "Second" });
  await using env = await mountInbox({ view: "inbox", threads: [first, second] });
  const { router } = env;
  const onList = () => {
    expect(router.state.location.pathname).toBe("/inbox");
    expect(router.state.location.search).toEqual({});
  };
  // Resolved in front: the next row opens in its place, so Back skips it.
  await vi.waitFor(() => expect(requestRow(first)).not.toBeNull());
  requestRow(first)!.click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRequest: requestKey(first) }),
  );
  const bar = page.getByRole("region", { name: "Waiting on you" });
  await expect.element(bar).toMatchTextContent(/First token/);
  updateFakeThread({ ...first, pendingRuntimeRequest: null });
  await vi.waitFor(() => {
    expect(router.state.location.pathname).not.toBe("/inbox");
    expect(router.state.location.search.inboxRequest).not.toBe(requestKey(first));
  });
  await act(() => router.history.back());
  await vi.waitFor(onList);

  // Left open, then resolved elsewhere: Back to it shows Needs you's list, opening nothing.
  requestRow(second)!.click();
  await expect.element(bar).toMatchTextContent(/Second token/);
  // Its field takes focus once it shows, and an Escape typed there stays there.
  await vi.waitFor(() =>
    expect(
      document.activeElement?.closest('form[data-v2-item-type="secret_request"]'),
    ).toBeTruthy(),
  );
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(onList);
  updateFakeThread({ ...second, pendingRuntimeRequest: null });
  await vi.waitFor(() => expect(requestRow(second)).toBeNull());
  await act(() => router.history.back());
  await vi.waitFor(onList);
  expect(page.getByRole("region", { name: "Waiting on you" }).query()).toBeNull();
});

it("opens nothing in the Space switched to from an open request (r1 #2)", async () => {
  const first = threadAskingForSecret("switch", "Switch token", { title: "Switch" });
  const second = threadAskingForSecret("second-request", "Other token", { title: "Other" });
  await using env = await mountInbox({ view: "inbox", threads: [first, second] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(first)).not.toBeNull());
  requestRow(first)!.click();
  await expect
    .element(page.getByRole("region", { name: "Waiting on you" }))
    .toMatchTextContent(/Switch token/);
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  expect(router.state.location.search).toEqual({});
});

it("reads Waiting on you on a Running ask whose thread waits on the user, listing its request once in Needs you", async () => {
  const waiting = threadAskingApproval("approving", { title: "Deploy lane", working: "running" });
  const link = `t3-thread://v2/${ENVIRONMENT_ID}/${waiting.id}`;
  const board = structuredClone(BOARD);
  const deploy = board.desks[0]!.items.find((item) => item.id === "deploy")!;
  Object.assign(deploy, { thread: link });
  await using env = await mountInbox({ view: "inbox", threads: [waiting], board });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(waiting)).not.toBeNull());
  await expect
    .element(page.elementLocator(requestRow(waiting)!))
    .toMatchTextContent(/Deploy lane.*Needs approval/);
  expect(document.querySelectorAll(`[data-inbox-key^="${threadKey(waiting)}"]`)).toHaveLength(1);
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(3));

  await tab(/^Running/).click();
  await expect
    .element(acting().getByRole("button", { name: /Deploy the fix\?/ }))
    .toMatchTextContent(/^Waiting on you: Deploy the fix\?/);
  await acting()
    .getByRole("button", { name: /Deploy the fix\?/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/deploy" }),
  );
  await expect
    .element(page.getByText(/^Waiting on you: its thread needs your answer/))
    .toBeVisible();
  expect(page.getByText("The bot is working on your answer.").query()).toBeNull();
});

it("reads Waiting on you on a Running ask whose answers go to its desk's waiting thread (r1 #9)", async () => {
  const waiting = threadAskingApproval("desk-approving", {
    title: "Desk lane",
    working: "running",
  });
  const board = structuredClone(BOARD);
  board.desks[0]!.thread = `t3-thread://v2/${ENVIRONMENT_ID}/${waiting.id}`;
  await using env = await mountInbox({ view: "inbox", threads: [waiting], board });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(waiting)).not.toBeNull());
  await tab(/^Running/).click();
  await expect
    .element(acting().getByRole("button", { name: /Deploy the fix\?/ }))
    .toMatchTextContent(/^Waiting on you: Deploy the fix\?/);
  await acting()
    .getByRole("button", { name: /Deploy the fix\?/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${waiting.id}`),
  );
  await expect
    .element(page.getByText(/^Waiting on you: its thread needs your answer/))
    .toBeVisible();
});

it("reads Waiting on you on a Running ask whose desk thread waits in another Space (xc#4)", async () => {
  const waiting = threadAskingApproval("waiting-in-other", {
    title: "Elsewhere lane",
    projectId: OTHER_PROJECT,
    working: "waiting",
  });
  const board = structuredClone(BOARD);
  board.desks[0]!.thread = `t3-thread://v2/${ENVIRONMENT_ID}/${waiting.id}`;
  await using _env = await mountInbox({ view: "inbox", threads: [waiting], board });
  await tab(/^Running/).click();
  await expect
    .element(acting().getByRole("button", { name: /Deploy the fix\?/ }))
    .toMatchTextContent(/^Waiting on you: Deploy the fix\?/);
  // Its request lists in its own Space's Needs you, not this one's.
  expect(requestRow(waiting)).toBeNull();
});

it("lists an MCP-launched lane's approval nowhere until its launcher is known, then in the launcher's Space (xc#3)", async () => {
  const launched = launchedLaneWithHistory("launch-cross", DESK_THREAD.id);
  const lane: FakeThread = {
    ...threadAskingApproval("launch-cross", { projectId: OTHER_PROJECT, working: "waiting" }),
    title: "Real lane",
    items: launched.items,
    launchedBy: DESK_THREAD.id,
  };
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  using _reads = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.getTurnItem,
    (input: { readonly threadId: ThreadId; readonly itemId: TurnItemId }) =>
      Effect.promise(async () => {
        if (input.threadId === lane.id) await held;
        return {
          item:
            (input.threadId === lane.id ? lane : DESK_THREAD).items.find(
              (item) => item.id === input.itemId,
            ) ?? null,
        };
      }),
  );
  resetLauncherCache();
  onTestFinished(resetLauncherCache);
  updateForkSettings({ sidebarHierarchyEnabled: true });
  await using _env = await mountInbox({ view: "inbox", threads: [lane] });
  await expect.element(mainRow(/How much budget/)).toBeVisible();
  expect(requestRow(lane)).toBeNull();
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await expect.element(tab(/^Needs you/)).toBeVisible();
  expect(requestRow(lane)).toBeNull();
  expect(tab(/^Needs you/).element().textContent).toBe("Needs you");

  release();
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(requestRow(lane)).not.toBeNull());
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  expect(requestRow(lane)).toBeNull();
});

it("looks up an MCP-launched lane's first item again once its thread changes, after a read that found none (r1 #7)", async () => {
  const launched = launchedLaneWithHistory("launch-late", DESK_THREAD.id);
  const lane: FakeThread = {
    ...threadAskingApproval("launch-late", { projectId: OTHER_PROJECT, working: "waiting" }),
    title: "Late lane",
    items: launched.items,
    launchedBy: DESK_THREAD.id,
  };
  let ready = false;
  let asked = 0;
  using _reads = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.getTurnItem,
    (input: { readonly threadId: ThreadId; readonly itemId: TurnItemId }) => {
      if (input.threadId === lane.id) asked += 1;
      return Effect.succeed({
        item:
          input.threadId === lane.id && !ready
            ? null
            : ((input.threadId === lane.id ? lane : DESK_THREAD).items.find(
                (item) => item.id === input.itemId,
              ) ?? null),
      });
    },
  );
  resetLauncherCache();
  onTestFinished(resetLauncherCache);
  updateForkSettings({ sidebarHierarchyEnabled: true });
  await using _env = await mountInbox({ view: "inbox", threads: [{ ...lane, runs: [] }] });
  await expect.element(mainRow(/How much budget/)).toBeVisible();
  await vi.waitFor(() => expect(asked).toBeGreaterThan(0));
  expect(requestRow(lane)).toBeNull();
  // Meanwhile its own project's Space has it (8d closing xc#4).
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(requestRow(lane)).not.toBeNull());
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("studio"));
  // The launch message lands with the first run: the thread's next change reads it again.
  ready = true;
  updateFakeThread({ ...lane, items: [...lane.items, { ...lane.items.at(-1)!, ordinal: 9 }] });
  await vi.waitFor(() => expect(requestRow(lane)).not.toBeNull());
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  expect(requestRow(lane)).toBeNull();
});

it("lists a launched lane's approval in its own Space once its launcher's read fails, and never holds an offline machine's (8d closing xc#4)", async () => {
  const lane: FakeThread = {
    ...threadAskingApproval("launch-unread", { projectId: OTHER_PROJECT, working: "waiting" }),
    title: "Unread lane",
    items: launchedLaneWithHistory("launch-unread", DESK_THREAD.id).items,
    launchedBy: DESK_THREAD.id,
  };
  const read = Promise.withResolvers<void>();
  using _reads = answerRpc(ORCHESTRATION_V2_WS_METHODS.getTurnItem, () =>
    Effect.promise(() => read.promise).pipe(Effect.andThen(Effect.die("no answer"))),
  );
  resetLauncherCache();
  onTestFinished(resetLauncherCache);
  await using _env = await mountInbox({ view: "inbox", threads: [lane] });
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await expect.element(tab(/^Needs you/)).toBeVisible();
  expect(requestRow(lane)).toBeNull();

  const shell = appAtomRegistry.get(
    environmentThreadShells.threadShellAtom(scopeThreadRef(ENVIRONMENT_ID, lane.id)),
  )!;
  const offline = { ...shell, environmentId: EnvironmentId.make("offline-machine") };
  function Held() {
    return [...useUnresolvedLaneKeys([shell, offline], "2026-03-17T20:00:00.000Z")].join();
  }
  await using probe = await render(
    <RegistryContext value={appAtomRegistry}>
      <Held />
    </RegistryContext>,
  );
  expect(probe.container.textContent).toBe(threadKey(lane));

  read.resolve();
  await vi.waitFor(() => expect(requestRow(lane)).not.toBeNull());
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("studio"));
  await expect.element(mainRow(/How much budget/)).toBeVisible();
  expect(requestRow(lane)).toBeNull();
});

it("lists an MCP-launched lane's approval in its launcher's Space with thread nesting off (r1 #8)", async () => {
  const launched = launchedLaneWithHistory("launch-flat", DESK_THREAD.id);
  const lane: FakeThread = {
    ...threadAskingApproval("launch-flat", { projectId: OTHER_PROJECT, working: "waiting" }),
    title: "Flat lane",
    items: launched.items,
    launchedBy: DESK_THREAD.id,
  };
  resetLauncherCache();
  onTestFinished(resetLauncherCache);
  updateForkSettings({ sidebarHierarchyEnabled: false });
  await using _env = await mountInbox({ view: "inbox", threads: [lane] });
  await vi.waitFor(() => expect(requestRow(lane)).not.toBeNull());
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await expect.element(tab(/^Needs you/)).toBeVisible();
  expect(requestRow(lane)).toBeNull();
});

it("lists a create_threads lane's approval in its creator's Space, and one that names no launcher in its own (closing xc#2, r2 #3)", async () => {
  const id = "thread:mcp:session:reviews:0";
  const prompted: FakeThread = {
    ...threadAskingApproval(id, { projectId: OTHER_PROJECT, working: "waiting" }),
    title: "Prompted lane",
    items: launchedLaneWithHistory(id, DESK_THREAD.id, "message:mcp:session:reviews:0").items,
    launchedBy: DESK_THREAD.id,
  };
  const promptless: FakeThread = {
    ...threadAskingApproval("thread:mcp:session:reviews:1", {
      projectId: OTHER_PROJECT,
      working: "waiting",
    }),
    title: "Promptless lane",
    launchedBy: DESK_THREAD.id,
  };
  // An agent's schedule starts a thread with no launch message either, under any id.
  const scheduled: FakeThread = {
    ...threadAskingApproval("0b1c-scheduled", { projectId: OTHER_PROJECT, working: "waiting" }),
    title: "Scheduled thread",
    launchedBy: DESK_THREAD.id,
  };
  resetLauncherCache();
  onTestFinished(resetLauncherCache);
  await using _env = await mountInbox({
    view: "inbox",
    threads: [prompted, promptless, scheduled],
  });
  await vi.waitFor(() => expect(requestRow(prompted)).not.toBeNull());
  expect(requestRow(promptless)).toBeNull();
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(requestRow(promptless)).not.toBeNull());
  await vi.waitFor(() => expect(requestRow(scheduled)).not.toBeNull());
  expect(requestRow(prompted)).toBeNull();
});

it.each([
  { placement: "nested as usual", moved: false },
  { placement: "moved to the main sidebar", moved: true },
])(
  "lists a lane's approval nowhere until the settled lane that launched it names its own launcher, then in the root's Space, $placement (closing xc#3)",
  async ({ moved }) => {
    const settledLane: FakeThread = {
      ...launchedLaneWithHistory("launch-middle", DESK_THREAD.id),
      projectId: OTHER_PROJECT,
      settledAt: "2026-03-17T19:00:00.000Z",
    };
    const lane: FakeThread = {
      ...threadAskingApproval("launch-deep", { projectId: OTHER_PROJECT, working: "waiting" }),
      title: "Deep lane",
      items: launchedLaneWithHistory("launch-deep", settledLane.id).items,
      launchedBy: settledLane.id,
    };
    const middleRead = Promise.withResolvers<void>();
    const asked: string[] = [];
    using _reads = answerRpc(
      ORCHESTRATION_V2_WS_METHODS.getTurnItem,
      (input: { readonly threadId: ThreadId; readonly itemId: TurnItemId }) => {
        asked.push(input.threadId);
        const thread = [settledLane, lane].find((candidate) => candidate.id === input.threadId);
        const item = thread?.items.find((candidate) => candidate.id === input.itemId) ?? null;
        return Effect.promise(async () => {
          if (thread === settledLane) await middleRead.promise;
          return { item };
        });
      },
    );
    resetLauncherCache();
    onTestFinished(resetLauncherCache);
    updateForkSettings({
      threadPlacementOverrides: moved ? { [threadKey(lane)]: "main" } : {},
    });
    await using _env = await mountInbox({ view: "inbox", threads: [settledLane, lane] });
    await spaceDot(/^Elsewhere/).click();
    await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
    await vi.waitFor(() => expect(asked).toContain(settledLane.id));
    await expect.element(tab(/^Needs you/)).toBeVisible();
    expect(requestRow(lane)).toBeNull();
    middleRead.resolve();
    await spaceDot(/^Studio/).click();
    await vi.waitFor(() => expect(requestRow(lane)).not.toBeNull());
    await spaceDot(/^Elsewhere/).click();
    await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
    expect(requestRow(lane)).toBeNull();
  },
);

it("lists a delegated lane's approval in its root thread's Space, and a request in another Space only there", async () => {
  const lane = threadAskingApproval("lane-approve", {
    title: "Approve the deploy",
    delegatedTaskOf: DESK_THREAD.id,
    working: "waiting",
  });
  const elsewhere = threadAskingForSecret("elsewhere-vault", "Billing key", {
    title: "Pay the bill",
    projectId: OTHER_PROJECT,
  });
  await using _env = await mountInbox({ view: "inbox", threads: [lane, elsewhere] });
  await vi.waitFor(() => expect(requestRow(lane)).not.toBeNull());
  expect(requestRow(elsewhere)).toBeNull();
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(3));

  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await vi.waitFor(() => expect(requestRow(elsewhere)).not.toBeNull());
  expect(requestRow(lane)).toBeNull();
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(1));
});

it("lists a lane's request only in its root thread's Space, its own project's Space aside (r1 #3)", async () => {
  const lane = threadAskingApproval("lane-move", {
    title: "Move the data",
    delegatedTaskOf: DESK_THREAD.id,
    projectId: OTHER_PROJECT,
    working: "waiting",
  });
  await using _env = await mountInbox({ view: "inbox", threads: [lane] });
  await vi.waitFor(() => expect(requestRow(lane)).not.toBeNull());
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(3));
  // The lane's own project's Space has nothing waiting.
  expect(spaceDot(/^Elsewhere, asks waiting$/).query()).toBeNull();
  await expect.element(spaceDot(/^Elsewhere$/)).toBeVisible();

  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await vi.waitFor(() => expect(tab(/^Needs you/).query()?.textContent).toBe("Needs you"));
  expect(requestRow(lane)).toBeNull();
});

it("advances and jumps through Needs you in its listed order, a request between two asks opening as a request (x1 #4)", async () => {
  // Asked after the budget ask was checked, so listed between it and the anytime copy ask.
  const asking = threadAskingApproval("between-asks", { title: "Run the backfill" });
  const between: FakeThread = {
    ...asking,
    pendingRuntimeRequest: {
      ...asking.pendingRuntimeRequest!,
      createdAt: DateTime.makeUnsafe("2026-12-10T12:00:00.000Z"),
    },
  };
  await using env = await mountInbox({
    view: "inbox",
    threads: [between],
    inboxShortcuts: { jumpToAsk: "mod+1" },
  });
  const { router } = env;
  await vi.waitFor(() =>
    expect(
      [...(mainAsks().query()?.querySelectorAll<HTMLElement>("[data-inbox-key]") ?? [])].map(
        (row) => row.dataset.inboxKey,
      ),
    ).toEqual(["studio/budget", requestKey(between), "studio/copy"]),
  );
  await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({ inboxRequest: requestKey(between) }),
  );

  await act(() => router.navigate({ to: "/inbox" }));
  await mainRow(/How much budget should each request hold\?/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await page
    .getByRole("article", { name: "Ask" })
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({ inboxRequest: requestKey(between) }),
  );
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${between.id}`);
});

const runOf = (id: string, extra: Record<string, unknown> = {}) =>
  fakeBoardRun(id, DESK_THREAD.id, extra);
const REVIEW_STEPS = [
  {
    name: "Scope",
    status: "done",
    summary: ["One", "Two", "Three", "Four", "Five", "Six", "Seven"].join("\n"),
  },
  { name: "Review 1", status: "done", summary: "4 findings" },
  { name: "Fixes 1", status: "done", summary: "Fixed 4" },
  { name: "Review 2", status: "done", summary: "1 finding" },
  { name: "Fixes 2", status: "done", summary: "Fixed 1" },
  { name: "Review 3", status: "running", summary: null },
  { name: "Push", status: "pending", summary: null },
];
const RUNS = [
  runOf("render/nightly"),
  runOf("render/review", {
    title: "Review loop",
    state: "stalled",
    note: "Nudged once at 9:46 PM; checking again at 10:01 PM.",
    steps: REVIEW_STEPS,
    current: 5,
    events: [{ at: "2026-03-17T19:30:00.000Z", text: "Reviewer started", step: "Review 3" }],
    lastEvent: { at: "2026-03-17T19:30:00.000Z", text: "Reviewer started" },
  }),
  runOf("render/bench", { title: "Benchmarks", state: "slow" }),
];
const boardWithRuns = (runs: ReadonlyArray<unknown> = RUNS) => ({
  ...BOARD,
  desks: [{ ...BOARD.desks[0]!, runs }],
});
const runningList = () => page.getByRole("region", { name: "Running" });
/** A run's key on the mounted environment's Board folder, or a `second` one's. */
const runKey = (id: string, { folder = "", desk = "studio" } = {}) =>
  `t3-environment:${ENVIRONMENT_ID}/inbox-board-${boardFolders}${folder}|${desk}/${id}`;

it("lists the desks' open runs in Running before the answered asks, stalled first, and counts them (8d 2)", async () => {
  await using _env = await mountInbox({ view: "inbox", board: boardWithRuns() });
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(4));
  await tab(/^Running/).click();
  await vi.waitFor(() =>
    expect(rowKeys(runningList())).toEqual([
      runKey("render/review"),
      runKey("render/bench"),
      runKey("render/nightly"),
      "studio/deploy",
    ]),
  );
  const titles: Readonly<Record<string, RegExp>> = {
    "render/review": /Review loop/,
    "render/bench": /Benchmarks/,
    "render/nightly": /Nightly build/,
  };
  const card = (id: string) => runningList().getByRole("listitem").filter({ hasText: titles[id]! });
  await expect.element(card("render/review")).toMatchTextContent(/Review loop · render/);
  await expect.element(card("render/review")).toMatchTextContent(/Stalled/);
  await expect
    .element(card("render/review").getByText("Nudged once at 9:46 PM; checking again at 10:01 PM."))
    .toBeVisible();
  await expect.element(card("render/bench")).toMatchTextContent(/Slow/);
  await expect.element(card("render/nightly")).toMatchTextContent(/Running/);
  await expect
    .element(card("render/nightly"))
    .toMatchTextContent(/Step 2 of 3: Compile · Compiled 60%/);
  expect(card("render/nightly").query()?.querySelector("[data-inbox-run-note]")).toBeNull();
  const segments = [
    ...(card("render/nightly").query()?.querySelectorAll<HTMLElement>("[data-run-step]") ?? []),
  ].map((segment) => segment.dataset.runStep);
  expect(segments).toEqual(["done", "running", "pending"]);
});

it("opens a run's job view, folds its done steps and past rounds, steps with ↑↓ and goes back with Escape (8d 2)", async () => {
  await using env = await mountInbox({ view: "inbox", board: boardWithRuns() });
  const { router } = env;
  await tab(/^Running/).click();
  await mainRow(/Nightly build/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxTab: "running",
      inboxRun: runKey("render/nightly"),
    }),
  );
  const view = page.getByRole("article", { name: "Job" });
  await expect.element(view.getByRole("heading", { name: "Nightly build" })).toBeVisible();
  await expect.element(view).toMatchTextContent(/Ship a signed build to the beta channel\./);
  await expect.element(view).toMatchTextContent(/on build-mac/);
  await expect.element(page.getByText("3 of 4", { exact: true })).toBeVisible();
  // The done step folds to its summary; the current one shows its last 4 events.
  const stepRow = (name: RegExp) => view.getByRole("listitem").filter({ hasText: name });
  await expect.element(stepRow(/^Fetch/)).toMatchTextContent(/Fetch.*Pulled main/);
  const events = () =>
    [...(view.query()?.querySelectorAll("[data-run-events] li") ?? [])].map((event) =>
      event.textContent?.replace(/\d+ \w+ ago$/, "").trim(),
    );
  expect(events().map((text) => text?.slice(0, 12))).toEqual([
    "Compiled 30%",
    "Compiled 40%",
    "Compiled 50%",
    "Compiled 60%",
  ]);
  await view.getByRole("button", { name: "Show 2 earlier" }).click();
  await vi.waitFor(() => expect(events()).toHaveLength(6));

  await userEvent.keyboard("{ArrowUp}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRun: runKey("render/bench") }),
  );
  await userEvent.keyboard("{ArrowUp}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRun: runKey("render/review") }),
  );
  // Past rounds fold into one row, and Scope lists 5 items and how many more.
  await expect.element(stepRow(/^Rounds/)).toHaveTextContent("Rounds 1–2 · 4 steps done · Fixed 1");
  expect(view.query()?.querySelector('[data-run-step-row="current"]')?.textContent).toMatch(
    /^Review 3/,
  );
  const scope = () => view.query()?.querySelectorAll("[data-run-summary-items] li").length;
  expect(scope()).toBe(5);
  await view.getByRole("button", { name: "2 more" }).click();
  await vi.waitFor(() => expect(scope()).toBe(7));
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}]{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRun: runKey("render/bench") }),
  );

  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "running" }));
  await vi.waitFor(() => expect(focusedKey()).toBe(runKey("render/bench")));
});

it("moves a run that left the feed to Recently closed as Ended, and back to Running when it returns (8d 2)", async () => {
  const board = boardWithRuns([
    runOf("render/nightly"),
    runOf("render/ship", { title: "Ship it", status: "done" }),
  ]);
  await using _env = await mountInbox({ view: "inbox", board });
  await tab(/^Running/).click();
  // A final status is the end, while the feed still lists it (r1 #16).
  await vi.waitFor(() =>
    expect(rowKeys(runningList())).toEqual([runKey("render/nightly"), "studio/deploy"]),
  );
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(2));
  board.desks[0]!.runs = [];
  await refreshBoard();
  await vi.waitFor(() => expect(rowKeys(runningList())).toEqual(["studio/deploy"]));
  await mainList()
    .getByRole("button", { name: /^Recently closed/ })
    .click();
  const closed = page.getByRole("region", { name: "Recently closed" });
  const row = (name: RegExp) => closed.getByRole("listitem").filter({ hasText: name });
  await expect.element(row(/Nightly build/)).toMatchTextContent(/Ended/);
  // Last seen finished: its own status.
  await expect.element(row(/Ship it/)).toMatchTextContent(/Done/);

  board.desks[0]!.runs = [runOf("render/nightly")];
  await refreshBoard();
  await vi.waitFor(() => expect(row(/Nightly build/).query()).toBeNull());
  await tab(/^Running/).click();
  await vi.waitFor(() =>
    expect(rowKeys(runningList())).toEqual([runKey("render/nightly"), "studio/deploy"]),
  );
});

it("opens a job hidden by Running's search, and says when its Board can't be read rather than that it ended (r1 #12, #13)", async () => {
  let failing = false;
  const second = (id: string) => runKey(id, { folder: "-second" });
  const other = { name: "Other", slug: "other", items: [], rows: [], today: [], errors: [] };
  await using env = await mountInbox({
    view: "inbox",
    board: { built: BOARD.built, desks: [other] },
    secondBoard: () => (failing ? null : boardWithRuns()),
  });
  const { router } = env;
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(runningList())).toHaveLength(4));
  await userEvent.keyboard(searchKey);
  await insertText("benchmarks");
  await vi.waitFor(() => expect(rowKeys(runningList())).toEqual([second("render/bench")]));
  await act(() =>
    router.navigate({
      to: "/inbox",
      search: { inboxTab: "running", inboxRun: second("render/nightly") },
    }),
  );
  const view = page.getByRole("article", { name: "Job" });
  await expect.element(view.getByRole("heading", { name: "Nightly build" })).toBeVisible();

  // As after a reload: its Board fails its read with nothing read before.
  failing = true;
  __resetBoardDataForTests();
  await refreshBoard();
  await vi.waitFor(() => expect(readLatestBoardSnapshot().failed).toEqual([ENVIRONMENT_ID]));
  const main = () => document.querySelector("[data-inbox-main]")?.textContent ?? "";
  await vi.waitFor(() => expect(main()).toMatch(/Couldn't read this job's board/));
  expect(main()).not.toMatch(/no longer running/);
  expect(router.state.location.search).toMatchObject({ inboxRun: second("render/nightly") });
  failing = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.element(view.getByRole("heading", { name: "Nightly build" })).toBeVisible();
});

it("steps from Running's last job to its answered ask and back, one list on both panels (r1 #14)", async () => {
  await using env = await mountInbox({ view: "inbox", board: boardWithRuns() });
  const { router } = env;
  await tab(/^Running/).click();
  await mainRow(/Nightly build/).click();
  await expect.element(page.getByText("3 of 4", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Next job" })).toBeEnabled();
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/deploy" }),
  );
  const position = () => document.querySelector("[data-inbox-ask-position]")?.textContent;
  await vi.waitFor(() => expect(position()).toBe("4 of 4"));
  await page.getByRole("button", { name: "Previous ask" }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxTab: "running",
      inboxRun: runKey("render/nightly"),
    }),
  );
});

it("comes back to an open job after a Space switch (r1 #15)", async () => {
  await using env = await mountInbox({ view: "inbox", board: boardWithRuns() });
  const { router } = env;
  await tab(/^Running/).click();
  await mainRow(/Nightly build/).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxRun: runKey("render/nightly") }),
  );
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await spaceDot(/^Studio/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("studio"));
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxTab: "running",
      inboxRun: runKey("render/nightly"),
    }),
  );
  await expect
    .element(
      page.getByRole("article", { name: "Job" }).getByRole("heading", { name: "Nightly build" }),
    )
    .toBeVisible();
});

it("keeps a closed job's last seen steps in Recently closed, in a read-only job view (r1 #17)", async () => {
  const board = boardWithRuns([
    runOf("render/proof", {
      title: "Proof",
      steps: [
        { name: "Build", status: "done", summary: "Built first pass" },
        { name: "Verify", status: "running" },
      ],
      current: 1,
    }),
  ]);
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(runningList())).toContain(runKey("render/proof")));
  board.desks[0]!.runs = [];
  await refreshBoard();
  await vi.waitFor(() => expect(rowKeys(runningList())).toEqual(["studio/deploy"]));
  await mainList()
    .getByRole("button", { name: /^Recently closed/ })
    .click();
  const closed = page.getByRole("region", { name: "Recently closed" });
  await closed.getByRole("button", { name: /Proof/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxTab: "closed",
      inboxClosed: `run:${runKey("render/proof")}`,
    }),
  );
  const view = page.getByRole("article", { name: "Job" });
  await expect.element(view.getByRole("heading", { name: "Proof" })).toBeVisible();
  await expect.element(view).toMatchTextContent(/Last seen/);
  await expect.element(view).toMatchTextContent(/Build.*Built first pass/);
  await expect.element(view).toMatchTextContent(/Verify/);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "closed" }));
});

it("lists another Space's runs only in that Space (8d 2)", async () => {
  const other = {
    name: "Other",
    slug: "other",
    thread: DESK_LINK,
    items: [],
    rows: [],
    today: [],
    errors: [],
    runs: [runOf("other/far", { title: "Far job" })],
  };
  await using _env = await mountInbox({
    view: "inbox",
    board: { ...BOARD, desks: [...BOARD.desks, other] },
  });
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(runningList())).toEqual(["studio/deploy"]));
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(1));
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await tab(/^Running/).click();
  await vi.waitFor(() =>
    expect(rowKeys(runningList())).toEqual([runKey("other/far", { desk: "other" })]),
  );
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** Projects' tests read health at a fixed time, which pins the date the app reads. */
const PROJECTS_NOW = Date.parse("2026-12-21T19:00:00.000Z");
function pinProjectsClock(): Disposable {
  vi.setSystemTime(new Date(PROJECTS_NOW));
  return { [Symbol.dispose]: () => void vi.useRealTimers() };
}
/** The Mac's calendar date `days` after PROJECTS_NOW, as a desk writes a due date. */
const dueIn = (days: number) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: systemTimeZone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(PROJECTS_NOW + days * DAY_MS);
const BEACON_THREAD: FakeThread = {
  ...threadWithHistory("beacon", 1),
  pullRequests: [
    {
      host: "github.com",
      repository: "acme/render",
      number: 7,
      url: "https://github.com/acme/render/pull/7",
      source: "manual",
      linkedAt: "2026-03-17T12:00:00.000Z",
      snapshot: {
        state: "open",
        title: "Logo refresh",
        headBranch: "logo",
        baseBranch: "main",
        isDraft: false,
        updatedAt: "2026-03-17T12:00:00.000Z",
        syncedAt: "2026-03-17T12:00:00.000Z",
      },
      stack: null,
    },
  ],
};
const BEACON_LINK = `t3-thread://v2/${ENVIRONMENT_ID}/${BEACON_THREAD.id}`;
/** Five projects, three pinned; one has no thread and waits on a person, due in five weeks. */
const PROJECTS = (pinned = true) => [
  fakeBoardProject("Ember", {
    priority: "3",
    next: "Pick a printer",
    chunks: [{ title: "Print run", state: "todo", note: "" }],
    updatedAt: new Date(PROJECTS_NOW).toISOString(),
  }),
  fakeBoardProject("Atlas launch", {
    priority: "1",
    due: dueIn(35),
    pinned,
    chunks: [
      { title: "Outline", state: "done", note: "" },
      { title: "Contract", state: "waiting", note: "With Morgan" },
      { title: "Launch", state: "todo", note: "" },
    ],
    waiting: { on: "Morgan", since: new Date(PROJECTS_NOW - 2 * DAY_MS - 60_000).toISOString() },
    linear: "https://linear.app/acme/project/atlas-launch",
  }),
  fakeBoardProject("Cobalt", {
    due: dueIn(20),
    pinned,
    next: "Book the venue",
    updatedAt: new Date(PROJECTS_NOW).toISOString(),
  }),
  fakeBoardProject("Dune", { updatedAt: new Date(PROJECTS_NOW - 10 * DAY_MS).toISOString() }),
  fakeBoardProject("Beacon", {
    priority: "1",
    due: dueIn(-1),
    pinned,
    thread: BEACON_LINK,
    chunks: [
      { title: "Logo", state: "active", note: "Final logo pass" },
      { title: "Print", state: "todo", note: "" },
    ],
  }),
];
const boardWithProjects = (pinned = true) => ({
  ...BOARD,
  desks: [
    {
      ...BOARD.desks[0]!,
      items: [
        ...BOARD.desks[0]!.items,
        {
          id: "logo",
          type: "decide",
          ask: "Approve the logo?",
          when: "now",
          thread: BEACON_LINK,
          options: ["Yes"],
        },
      ],
      projects: PROJECTS(pinned),
      runs: [
        fakeBoardRun("render/logo", BEACON_THREAD.id, { title: "Logo export" }),
        runOf("render/nightly"),
      ],
    },
  ],
});
const projectsList = () => page.getByRole("region", { name: "Projects" });
/** The cards' order: in progress, then waiting on others, then up next. */
const PROJECT_ORDER = [
  "studio/Beacon",
  "studio/Cobalt",
  "studio/Dune",
  "studio/Atlas launch",
  "studio/Ember",
];
const projectView = () => page.getByRole("article", { name: "Project" });
const projectTitle = (name: string) => projectView().getByRole("heading", { level: 2, name });
const projectCard = (name: string) =>
  projectsList()
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: new RegExp(`^${name}`) }) });
const widgets = () => page.getByRole("list", { name: "Widgets" });
const widgetButton = (name: string) =>
  widgets()
    .getByRole("button")
    .filter({ hasText: new RegExp(name) });
const widgetKeys = () =>
  [...(widgets().query()?.querySelectorAll<HTMLElement>("[data-project-widget]") ?? [])].map(
    (widget) => widget.dataset.projectWidget,
  );

it("lists the Space's projects in groups, by priority, due date and name, each card with its ring, pill, next step and links (8d 3, 5)", async () => {
  using _clock = pinProjectsClock();
  await using env = await mountInbox({
    view: "inbox",
    board: boardWithProjects(),
    threads: [BEACON_THREAD],
  });
  const { router } = env;
  // Its place is over the Space's pinned projects, with Artifacts after them.
  const names = (selector: string) =>
    [...(sections().query()?.querySelectorAll(selector) ?? [])].map((button) =>
      button.textContent?.replace(/\d+$/, ""),
    );
  expect(names(":scope > ul > li > button")).toEqual([
    "Needs you",
    "Running",
    "Snoozed",
    "Projects",
    "Artifacts",
  ]);
  await vi.waitFor(() => expect(names("ul ul button")).toHaveLength(3));
  expect(
    tab(/^Projects/)
      .element()
      .closest("li")
      ?.querySelector("ul"),
  ).toBe(widgets().element());
  expect(sections().element().parentElement!.querySelector('[role="separator"]')).toBeNull();
  await expect.element(tab(/^Projects/)).toMatchTextContent(chipCount(5));
  await tab(/^Projects/).click();
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "projects" }));
  await vi.waitFor(() => expect(rowKeys(projectsList())).toEqual(PROJECT_ORDER));
  const group = (name: string) => rowKeys(projectsList().getByRole("list", { name }));
  expect(group("In progress")).toEqual(PROJECT_ORDER.slice(0, 3));
  expect(group("Waiting on others")).toEqual(["studio/Atlas launch"]);
  expect(group("Up next")).toEqual(["studio/Ember"]);
  await expect.element(searchField()).toHaveAttribute("placeholder", "Search projects");

  const health = (name: string) =>
    projectCard(name).query()?.querySelector<HTMLElement>("[data-project-health]")?.dataset;
  expect(health("Beacon")?.projectHealth).toBe("overdue");
  expect(health("Atlas launch")?.projectHealth).toBe("waiting");
  expect(health("Cobalt")?.projectHealth).toBe("onTrack");
  expect(health("Dune")?.projectHealth).toBe("stale");
  // Up next with nothing to flag.
  expect(health("Ember")).toBeUndefined();
  await expect.element(projectCard("Beacon")).toMatchTextContent(/Overdue/);
  await expect.element(projectCard("Atlas launch")).toMatchTextContent(/Waiting on Morgan · 2d/);
  await expect.element(projectCard("Cobalt")).toMatchTextContent(/Next: Book the venue/);
  const atlas = projectCard("Atlas launch");
  await expect.element(atlas.getByRole("img", { name: "1 of 3 done" })).toBeVisible();
  expect(
    [...(atlas.query()?.querySelectorAll<SVGElement>("[data-milestone-state]") ?? [])].map(
      (segment) => segment.dataset.milestoneState,
    ),
  ).toEqual(["done", "waiting", "todo"]);

  // Beacon's thread reaches its ask, its run and its PR; Atlas, with no thread, reaches none.
  const beacon = projectCard("Beacon");
  expect(
    [...(beacon.query()?.querySelectorAll<HTMLElement>("[data-project-run]") ?? [])].map(
      (run) => run.dataset.projectRun,
    ),
  ).toEqual([runKey("render/logo")]);
  for (const name of ["Atlas launch", "Cobalt"]) {
    expect(projectCard(name).query()?.querySelector("[data-project-chips]")).toBeNull();
  }
  await beacon.getByRole("button", { name: /Logo refresh/ }).click();
  await vi.waitFor(() =>
    expect(
      Object.values(useRightPanelStore.getState().byThreadKey).some((panel) =>
        panel.surfaces.some((surface) => surface.kind === "pull-request" && surface.number === 7),
      ),
    ).toBe(true),
  );
  expect(router.state.location.search).toEqual({ inboxTab: "projects" });
  // The panel beside it leaves the list the narrow cards, whose links are in the open project.
  await expect.element(beacon.getByRole("button", { name: /Logo export/ })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Close panel" }).click();
  await beacon.getByRole("button", { name: /Logo export/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxTab: "running",
      inboxRun: runKey("render/logo"),
    }),
  );
  await act(() => router.navigate({ to: "/inbox", search: { inboxTab: "projects" } }));
  await projectCard("Beacon")
    .getByRole("button", { name: /Approve the logo/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/logo" }),
  );
});

it("steps through Projects with ↑↓ in the order shown, and searches names, next steps and milestones, saying which one matched (8d 3)", async () => {
  using _clock = pinProjectsClock();
  await using env = await mountInbox({
    view: "inbox",
    board: boardWithProjects(),
    threads: [BEACON_THREAD],
  });
  const { router } = env;
  await tab(/^Projects/).click();
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/Beacon"));
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/Cobalt"));
  await userEvent.keyboard("{ControlOrMeta>}{ArrowDown}{/ControlOrMeta}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/Ember"));
  await userEvent.keyboard("{ControlOrMeta>}{ArrowUp}{/ControlOrMeta}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/Beacon"));

  await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
  await userEvent.keyboard("venue");
  await vi.waitFor(() => expect(rowKeys(projectsList())).toEqual(["studio/Cobalt"]));
  await userEvent.clear(page.getByRole("searchbox"));
  await userEvent.keyboard("contract");
  await vi.waitFor(() => expect(rowKeys(projectsList())).toEqual(["studio/Atlas launch"]));
  await expect
    .element(projectCard("Atlas launch").getByText("Contract", { exact: true }))
    .toBeVisible();
  await expect.element(projectCard("Atlas launch")).toMatchTextContent(/Milestone: Contract/);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(rowKeys(projectsList())).toHaveLength(5));

  // Open Needs you treats Projects as away from Needs you.
  await userEvent.keyboard(openInboxKey);
  await vi.waitFor(() => expect(router.state.location.search).toEqual({}));
});

it("opens a project from its card and Enter in the list's place, with its milestones, wait, thread and links, and steps and goes back as an ask does", async () => {
  using _clock = pinProjectsClock();
  await using env = await mountInbox({
    view: "inbox",
    board: boardWithProjects(),
    threads: [BEACON_THREAD],
  });
  const { router } = env;
  await tab(/^Projects/).click();
  await projectCard("Atlas launch").getByRole("button").click();
  await expect.element(projectTitle("Atlas launch")).toBeVisible();
  expect(router.state.location.search).toEqual({
    inboxTab: "projects",
    inboxProject: "studio/Atlas launch",
  });
  expect(projectsList().query()).toBeNull();
  const view = projectView();
  await expect.element(view.getByText("Studio", { exact: true })).toBeVisible();
  await expect.element(view.getByRole("img", { name: "1 of 3 done" })).toBeVisible();
  await expect
    .element(view.getByRole("region", { name: "Next" }))
    .toMatchTextContent(/Draft the next step/);
  // Open milestones with their notes; the finished one is folded.
  const milestones = view.getByRole("region", { name: "Milestones" });
  await expect.element(milestones).toMatchTextContent(/Contract · WaitingWith Morgan/);
  await expect.element(milestones.getByText("Launch")).toBeVisible();
  await expect.element(milestones.getByText("Outline")).not.toBeVisible();
  await milestones.getByText("1 done").click();
  await expect.element(milestones.getByText("Outline")).toBeVisible();
  await expect
    .element(view.getByRole("region", { name: "Waiting on" }))
    .toMatchTextContent(/Morgansince Dec 19 · 2d/);
  await expect
    .element(view.getByRole("link", { name: "Linear project" }))
    .toHaveAttribute("href", "https://linear.app/acme/project/atlas-launch");
  // It has no thread, so nothing to open.
  expect(page.getByRole("button", { name: "Open thread" }).query()).toBeNull();
  await expect.element(page.getByText("4 of 5", { exact: true })).toBeVisible();

  await userEvent.keyboard("{ArrowDown}");
  await expect.element(projectTitle("Ember")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Next project" })).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "projects" }));
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/Ember"));

  await userEvent.keyboard("{ControlOrMeta>}{ArrowUp}{/ControlOrMeta}");
  await userEvent.keyboard("{Enter}");
  await expect.element(projectTitle("Beacon")).toBeVisible();
  const linked = view.getByRole("region", { name: "Linked" });
  await expect.element(linked.getByRole("button", { name: /Logo export/ })).toBeVisible();
  await expect.element(linked.getByRole("button", { name: /Approve the logo/ })).toBeVisible();
  await linked.getByRole("button", { name: /Logo refresh.*#7/ }).click();
  await expect.element(page.getByRole("button", { name: "Close panel" })).toBeVisible();
  await page.getByRole("button", { name: "Open thread" }).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${BEACON_THREAD.id}`),
  );
});

it("shows the pinned projects as sidebar widgets, else the first four, and a widget opens its project (8d 4)", async () => {
  using _clock = pinProjectsClock();
  {
    await using _env = await mountInbox({
      view: "inbox",
      board: boardWithProjects(),
      threads: [BEACON_THREAD],
    });
    await vi.waitFor(() =>
      expect(widgetKeys()).toEqual(["studio/Beacon", "studio/Atlas launch", "studio/Cobalt"]),
    );
    const widget = (key: string) => widgetButton(key.replace("studio/", ""));
    // Who it waits on, else its live run, else what's next; its health and ring for a screen reader.
    await expect
      .element(widget("studio/Beacon"))
      .toMatchTextContent(/^BeaconOverdue Logo exportDue Dec 20Dec 20$/);
    await expect
      .element(widget("studio/Atlas launch"))
      .toMatchTextContent(/^Atlas launch Waiting on Morgan · 2dDue Jan 25Jan 25$/);
    await expect.element(widget("studio/Cobalt")).toMatchTextContent(/Book the venueDue/);
    await expect
      .element(widget("studio/Atlas launch").getByRole("img", { name: "1 of 3 done" }))
      .toBeVisible();
    // Its name lines up with the places' labels, its ring with their icons.
    const middle = (element: Element) => {
      const { left, width } = element.getBoundingClientRect();
      return Math.round(left + width / 2);
    };
    const place = tab(/^Projects/).element();
    const beacon = widget("studio/Beacon").element();
    expect(middle(beacon.querySelector("[data-project-ring]")!)).toBe(
      middle(place.querySelector("svg")!),
    );
    expect(Math.round(beacon.querySelector(".truncate")!.getBoundingClientRect().left)).toBe(
      Math.round(place.querySelector(".truncate")!.getBoundingClientRect().left),
    );
  }
  await using env = await mountInbox({
    view: "inbox",
    board: boardWithProjects(false),
    threads: [BEACON_THREAD],
  });
  const { router } = env;
  await vi.waitFor(() =>
    expect(widgetKeys()).toEqual([
      "studio/Beacon",
      "studio/Atlas launch",
      "studio/Cobalt",
      "studio/Dune",
    ]),
  );
  await widgetButton("Cobalt").click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({
      inboxTab: "projects",
      inboxProject: "studio/Cobalt",
    }),
  );
  await expect.element(projectTitle("Cobalt")).toBeVisible();
  // Its row is the selected one, not Projects.
  const selected = () =>
    [...sections().element().querySelectorAll<HTMLElement>('[aria-current="page"]')].map(
      (row) => row.dataset.projectWidget ?? row.textContent,
    );
  expect(selected()).toEqual(["studio/Cobalt"]);
  // From an open project, another widget opens its own.
  await widgetButton("Dune").click();
  await expect.element(projectTitle("Dune")).toBeVisible();
  expect(selected()).toEqual(["studio/Dune"]);
  // One with no row leaves Projects selected, as its list does.
  await userEvent.keyboard("{ArrowDown}{ArrowDown}");
  await expect.element(projectTitle("Ember")).toBeVisible();
  expect(selected()).toEqual(["Projects5"]);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/Ember"));
  expect(selected()).toEqual(["Projects5"]);
});

it("opens a widget's own project through a Projects search that hides it, clearing the search (r1 #10)", async () => {
  using _clock = pinProjectsClock();
  await using _env = await mountInbox({
    view: "inbox",
    board: boardWithProjects(),
    threads: [BEACON_THREAD],
  });
  await tab(/^Projects/).click();
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/Beacon"));
  await userEvent.keyboard(searchKey);
  await insertText("venue");
  await vi.waitFor(() => expect(rowKeys(projectsList())).toEqual(["studio/Cobalt"]));
  await tab(/^Needs you/).click();
  await widgetButton("Beacon").click();
  await expect.element(projectTitle("Beacon")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/Beacon"));
  expect(rowKeys(projectsList())).toHaveLength(5);
  await expect.element(searchField()).toHaveValue("");
  // A search that keeps the card stays.
  await userEvent.keyboard(searchKey);
  await insertText("logo");
  await vi.waitFor(() => expect(rowKeys(projectsList())).toEqual(["studio/Beacon"]));
  await widgetButton("Beacon").click();
  await expect.element(projectTitle("Beacon")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("searchbox")).toHaveValue("logo");
});

it("says so, with a way back, when an open project leaves the Board, and a Space comes back on the one it had open", async () => {
  using _clock = pinProjectsClock();
  const board = structuredClone(boardWithProjects());
  await using env = await mountInbox({ view: "inbox", board, threads: [BEACON_THREAD] });
  const { router } = env;
  await widgetButton("Cobalt").click();
  await expect.element(projectTitle("Cobalt")).toBeVisible();
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await expect.element(projectView()).not.toBeInTheDocument();
  await spaceDot(/^Studio/).click();
  await expect.element(projectTitle("Cobalt")).toBeVisible();

  const desk = board.desks[0]!;
  desk.projects = desk.projects.filter((project) => project.name !== "Cobalt");
  await refreshBoard();
  await expect.element(page.getByText("This project is no longer listed here.")).toBeVisible();
  await page.getByRole("button", { name: "Back to Projects" }).click();
  await vi.waitFor(() => expect(router.state.location.search).toEqual({ inboxTab: "projects" }));
  await vi.waitFor(() => expect(rowKeys(projectsList())).toHaveLength(4));
});

it("caps a card's links at three and opens the project for the rest", async () => {
  using _clock = pinProjectsClock();
  const board = boardWithProjects();
  const desk = board.desks[0]!;
  desk.runs.push(fakeBoardRun("render/print", BEACON_THREAD.id, { title: "Print proof" }));
  await using _env = await mountInbox({ view: "inbox", board, threads: [BEACON_THREAD] });
  await tab(/^Projects/).click();
  const chips = projectCard("Beacon").getByRole("button");
  // Its own button, three links and "+1".
  await vi.waitFor(() => expect(chips.elements()).toHaveLength(5));
  await projectCard("Beacon").getByRole("button", { name: "Show 1 more" }).click();
  await expect
    .element(
      projectView()
        .getByRole("region", { name: "Linked" })
        .getByRole("button", { name: /Logo refresh/ }),
    )
    .toBeVisible();
});

it("lists another Space's projects only in that Space (8d 3)", async () => {
  using _clock = pinProjectsClock();
  const other = {
    name: "Other",
    slug: "other",
    thread: DESK_LINK,
    items: [],
    rows: [],
    today: [],
    errors: [],
    projects: [fakeBoardProject("Faraway", { pinned: true })],
  };
  await using _env = await mountInbox({
    view: "inbox",
    board: { ...boardWithProjects(), desks: [...boardWithProjects().desks, other] },
    threads: [BEACON_THREAD],
  });
  await tab(/^Projects/).click();
  await vi.waitFor(() => expect(rowKeys(projectsList())).toHaveLength(5));
  expect(rowKeys(projectsList())).not.toContain("other/Faraway");
  expect(widgetKeys()).not.toContain("other/Faraway");
  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await vi.waitFor(() => expect(widgetKeys()).toEqual(["other/Faraway"]));
});

it("draws only the widget kinds it knows (8d 4)", async () => {
  await using screen = await render(
    <InboxWidgetSlot widgets={[{ kind: "stat", key: "stat:open-prs" }]} openKey={null} />,
  );
  expect(screen.container.querySelector("ul")).toBeNull();
});

/** What each sidebar row that isn't a thread measures, by its text. */
const sidebarRowMeasures = () =>
  Object.fromEntries(
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-testid="space-header"], [data-fork-sidebar-menu] [data-sidebar="menu-button"]',
      ),
    ].map((row) => {
      const icon = row.querySelector("[data-space-badge], svg")!.getBoundingClientRect();
      const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, (node) =>
        node.textContent!.trim() === "" || node.parentElement!.closest("svg, .sr-only")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
      );
      const name = document.createRange();
      name.selectNodeContents(words.nextNode()!);
      const { left, height } = row.getBoundingClientRect();
      return [
        name.toString(),
        {
          height,
          icon: [icon.width, icon.height],
          inset: icon.left - left,
          gap: Math.round(name.getBoundingClientRect().left - icon.right),
        },
      ];
    }),
  );
const SIDEBAR_ROW = { height: 32, icon: [18, 18], inset: 8, gap: 8 };

it("draws the Space, the Inbox's places, projects and the Board's pages as one kind of sidebar row", async () => {
  using _clock = pinProjectsClock();
  {
    await using _env = await mountInbox({
      view: "inbox",
      board: boardWithProjects(),
      threads: [BEACON_THREAD],
    });
    await vi.waitFor(() => expect(widgetKeys()).toHaveLength(3));
    const names = ["Studio", "Needs you", "Running", "Snoozed", "Projects", "Artifacts"];
    expect(sidebarRowMeasures()).toEqual(
      Object.fromEntries(
        [...names, "Beacon", "Cobalt", "Atlas launch"].map((name) => [name, SIDEBAR_ROW]),
      ),
    );
  }
  await using _env = await mountInbox({ spacesOff: true });
  await expect.element(boardRow()).toBeVisible();
  expect(sidebarRowMeasures()).toEqual(
    Object.fromEntries(["Home", "Board", "Artifacts"].map((name) => [name, SIDEBAR_ROW])),
  );
});

// Last: turning Spaces off leaves the Board's shared reads in a state later mounts trip on.
it("keeps Home and the Board, keys and all, with Spaces off, and has no Inbox", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({ spacesOff: true });
  const { router } = env;
  const otherPath = `/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`;
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(otherPath));
  await expect.element(homeRow()).toBeVisible();
  await expect.element(boardRow()).toBeVisible();
  expect(sections().query()).toBeNull();
  expect(threadsSection().query()).toBeNull();
  expect(await paletteOffersHome()).toBe(true);
  await userEvent.keyboard(boardKey);
  await expect.element(boardTab()).toBeVisible();
  await userEvent.keyboard(boardKey);
  await vi.waitFor(() => expect(boardTab().query()).toBeNull());
  await act(() => router.navigate({ to: "/inbox" }));
  await vi.waitFor(() => expect(router.state.location.pathname).not.toBe("/inbox"));
});

const stepNextKey = "{ControlOrMeta>}{Shift>}]{/Shift}{/ControlOrMeta}";
const stepPreviousKey = "{ControlOrMeta>}{Shift>}[[{/Shift}{/ControlOrMeta}";
const DESK_REF = scopeThreadRef(ENVIRONMENT_ID, DESK_THREAD.id);
/** The Split layout's panel beside the list. */
const splitPane = () => document.querySelector<HTMLElement>("[data-inbox-split]");
/** The names of the Split panel's tabs, the one in front marked with an asterisk. */
const splitTabs = () =>
  [...document.querySelectorAll("[data-right-panel-tab-list] button[aria-pressed]")].map(
    (node) =>
      `${node.textContent?.trim()}${node.getAttribute("aria-pressed") === "true" ? "*" : ""}`,
  );
const panelTab = (name: string | RegExp) =>
  page
    .elementLocator(document.querySelector("[data-right-panel-tab-list]")!)
    .getByRole("button", { name, pressed: false });
const openRows = () =>
  rowKeys(mainList()).filter(
    (key) => document.querySelector(`[data-inbox-key="${key}"][aria-current="true"]`) !== null,
  );
const unreadRows = () =>
  rowKeys(mainAsks()).filter(
    (key) => document.querySelector(`[data-inbox-key="${key}"] [data-inbox-unread]`) !== null,
  );
/** What the thread's own right panel and details keep, by themselves. */
const deskPanel = () => {
  const { byThreadKey, threadPanelVisibilityByThreadKey } = useRightPanelStore.getState();
  const key = scopedThreadKey(DESK_REF);
  return { panel: byThreadKey[key], details: threadPanelVisibilityByThreadKey[key] };
};
const askCard = () => page.getByRole("article", { name: "Ask" });

it("Split: browsing asks always shows the ask itself, with the links it opened kept behind it, and never touches the thread's own panel (8e 2, 3, 4)", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({ view: "inbox", layout: "split", otherOnGitHub: true });
  const { router } = env;
  // The thread keeps a panel of its own open: a pull request, in front, and its details shown.
  await act(() => {
    useRightPanelStore.getState().openPullRequest(DESK_REF, {
      projectId: OTHER_PROJECT,
      repository: "acme/other",
      number: 7,
    });
  });
  await act(() => useRightPanelStore.getState().setThreadPanelOpen(DESK_REF, "inline", true));
  const before = deskPanel();
  expect(before).toMatchObject({ panel: { isOpen: true }, details: { inlineOpen: true } });

  await mainRow(/How much budget/).click();
  await expect.element(askCard().getByRole("heading", { name: /How much budget/ })).toBeVisible();
  expect(router.state.location.pathname).toBe("/inbox");
  expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" });
  // The list stays, its row marked open; the ask has its thread's composer, and one tab.
  expect(rowKeys(mainAsks())).toEqual(["studio/budget", "studio/copy"]);
  expect(openRows()).toEqual(["studio/budget"]);
  await expect.element(itemEditor()).toBeVisible();
  expect(splitTabs()).toEqual(["How much budget should each request hold?*"]);
  expect(document.querySelector("[data-thread-details-unit]")).toBeNull();

  await askCard().getByRole("link", { name: "the fix" }).click();
  await vi.waitFor(() =>
    expect(splitTabs()).toEqual(["How much budget should each request hold?", "#12*"]),
  );
  expect(askCard().query()).toBeNull();

  await userEvent.keyboard(stepNextKey);
  await expect.element(askCard().getByRole("heading", { name: /Send the launch/ })).toBeVisible();
  expect(splitTabs()).toEqual(["Send the launch note?*"]);
  expect(openRows()).toEqual(["studio/copy"]);

  await userEvent.keyboard(stepPreviousKey);
  await expect.element(askCard().getByRole("heading", { name: /How much budget/ })).toBeVisible();
  expect(splitTabs()).toEqual(["How much budget should each request hold?*", "#12"]);
  // Clicking the row of the ask already open puts the ask in front of its link as well.
  await panelTab("#12").click();
  await vi.waitFor(() => expect(askCard().query()).toBeNull());
  await mainRow(/How much budget/).click();
  await expect.element(askCard()).toBeVisible();

  expect(deskPanel()).toEqual(before);
  await act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${DESK_THREAD.id}` }));
  await vi.waitFor(() => expect(splitTabs()).toEqual(["#7*"]));
  expect(deskPanel()).toEqual(before);
});

/** The Board with its "copy" ask over a second thread instead of the desk's. */
const boardOverTwoThreads = (second: FakeThread) => ({
  ...BOARD,
  desks: BOARD.desks.slice(0, 1).map((desk) => ({
    ...desk,
    items: desk.items.map((item) =>
      item.id === "copy"
        ? { ...item, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${second.id}` }
        : item,
    ),
  })),
});

it("Split: a link stays with the ask that opened it, from its card alone, over another thread, and from Full (8e 3, 4)", async () => {
  closeBoardTabsAfter();
  const second = threadWithHistory("second-desk", 1);
  await using env = await mountInbox({
    view: "inbox",
    layout: "split",
    otherOnGitHub: true,
    threads: [second],
    board: boardOverTwoThreads(second),
  });
  const { router } = env;
  const secondPanel = () =>
    useRightPanelStore.getState().byThreadKey[
      scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, second.id))
    ];
  const openLink = async () => {
    await askCard().getByRole("link", { name: "the fix" }).click();
    await vi.waitFor(() => expect(splitTabs()).toContain("#12*"));
  };
  const stepsToCopy = async () => {
    await userEvent.keyboard(stepNextKey);
    await expect.element(askCard().getByRole("heading", { name: /Send the launch/ })).toBeVisible();
    expect(splitTabs()).toEqual(["Send the launch note?*"]);
    expect(secondPanel()).toBeUndefined();
  };
  await mainRow(/How much budget/).click();
  await openLink();
  await stepsToCopy();
  expect(deskPanel().panel).toBeUndefined();

  // Its answers go to a new thread now, so it opens as its card alone, with a panel of its own.
  await act(() => router.navigate({ to: "/inbox", search: {} }));
  routeToNewThread("studio/budget");
  await mainRow(/How much budget/).click();
  await expect.element(askCard()).toBeVisible();
  await openLink();
  await stepsToCopy();

  // A link Full left open beside its thread isn't carried on in Split either.
  await act(() => router.navigate({ to: "/inbox", search: {} }));
  localStorage.removeItem("t3code:fork:board-answer-routes");
  await act(() => updateForkSettings({ inboxLayout: "full" }));
  await mainRow(/How much budget/).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`),
  );
  await openLink();
  await act(() => updateForkSettings({ inboxLayout: "split" }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await expect.element(askCard()).toBeVisible();
  await stepsToCopy();
});

/** A thread whose one turn changed a file. Its folds stay open for a later test of the same name. */
function threadWithEdit(name: string): FakeThread {
  const history = threadWithHistory(name, 1);
  return {
    ...history,
    items: history.items.flatMap((item) =>
      item.type === "assistant_message"
        ? [
            {
              ...item,
              id: TurnItemId.make(`${name}-edit`),
              type: "file_change" as const,
              fileName: "src/limit.ts",
              additions: 1,
              deletions: 1,
            } as unknown as (typeof history.items)[number],
            item,
          ]
        : [item],
    ),
  };
}

async function openToolDiff() {
  await page.getByRole("button", { name: /^Worked for/ }).click();
  await page.getByRole("button", { name: "Changed 1 file" }).click();
  await page.getByRole("button", { name: "Open diff" }).click();
}

it("Split: a tool's diff opens in the thread itself, and no key opens one beside the ask (8e closing xc#2)", async () => {
  closeBoardTabsAfter();
  const editing = threadWithEdit("editing");
  const ref = scopeThreadRef(ENVIRONMENT_ID, editing.id);
  const saved = () => useDiffPanelStore.getState().byThreadKey[scopedThreadKey(ref)];
  await using env = await mountInbox({
    view: "inbox",
    layout: "split",
    threads: [editing],
    board: boardOverTwoThreads(editing),
  });
  const { router } = env;
  await act(() => useDiffPanelStore.getState().selectGitScope(ref, "unstaged"));
  onTestFinished(() => useDiffPanelStore.getState().removeThread(ref));
  await mainRow(/Send the launch note\?/).click();
  await expect.element(askCard()).toBeVisible();
  await userEvent.keyboard("{ControlOrMeta>}d{/ControlOrMeta}");
  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await expect.element(page.getByRole("button", { name: /^Hide conversation/ })).toBeVisible();
  expect(splitTabs()).toEqual(["Send the launch note?*"]);
  expect(saved()).toEqual({ kind: "unstaged" });

  await openToolDiff();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${editing.id}`),
  );
  await vi.waitFor(() => expect(splitTabs()).toHaveLength(1));
  expect(saved()).toMatchObject({ kind: "tool-call", itemId: "editing-edit" });
  const { byThreadKey } = useRightPanelStore.getState();
  const kindsIn = (panel: typeof ref) =>
    selectThreadRightPanelState(byThreadKey, panel).surfaces.map((surface) => surface.kind);
  expect(kindsIn(ref)).toEqual(["diff"]);
  expect(kindsIn(inboxAskPanelRef(ENVIRONMENT_ID, "ask", "studio/copy"))).toEqual(["inbox"]);
});

it("Split: a side chat's tool diff opens in that side chat", async () => {
  closeBoardTabsAfter();
  const editing: FakeThread = {
    ...threadWithEdit("side-editing"),
    sideChatOf: DESK_THREAD.id,
  };
  const ref = scopeThreadRef(ENVIRONMENT_ID, editing.id);
  onTestFinished(() => useDiffPanelStore.getState().removeThread(ref));
  await using env = await mountInbox({
    view: "inbox",
    layout: "split",
    threads: [editing],
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await expect.element(askCard()).toBeVisible();
  await act(() =>
    useRightPanelStore
      .getState()
      .openThread(scopeThreadRef(ENVIRONMENT_ID, DESK_THREAD.id), editing.id),
  );
  await expect.element(page.getByTestId("side-thread-pane")).toBeVisible();
  await openToolDiff();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${editing.id}`),
  );
  expect(useDiffPanelStore.getState().byThreadKey[scopedThreadKey(ref)]).toMatchObject({
    kind: "tool-call",
    itemId: "side-editing-edit",
  });
  const { byThreadKey } = useRightPanelStore.getState();
  expect(
    selectThreadRightPanelState(byThreadKey, ref).surfaces.map((surface) => surface.kind),
  ).toEqual(["diff"]);
});

it("Split: with the ask's thread popped out, a link in one of its tabs still opens beside the ask (8e closing xc#3)", async () => {
  closeBoardTabsAfter();
  using _rendered = { [Symbol.dispose]: () => localStorage.removeItem("t3code.renderMarkdown") };
  await using _env = await mountInbox({
    view: "inbox",
    layout: "split",
    otherOnGitHub: true,
    board: boardWithLinkedAsk("Read [the report](notes/report.md)."),
    files: {
      "/desks/studio/open/notes/report.md":
        "See [the fix](https://github.com/acme/other/pull/12) and " +
        "[the vendor notes](/desks/studio/open/notes/vendor.md).\n",
      "/desks/studio/open/notes/vendor.md": "Vendor notes.\n",
    },
  });
  await mainRow(/How much budget/).click();
  await askCard().getByRole("link", { name: "the report" }).click();
  await page.getByRole("button", { name: "Show rendered markdown" }).click();
  await expect.element(page.getByRole("link", { name: "the fix" })).toBeVisible();
  await act(() =>
    useThreadPopoutStore.setState({
      popouts: [
        {
          key: scopedThreadKey(DESK_REF),
          name: "popout",
          threadRef: DESK_REF,
          window,
          chat: document.createElement("div"),
          popups: document.createElement("div"),
          ChatView: () => null,
          stopMirroringStyles: () => {},
        } as unknown as ThreadPopout,
      ],
    }),
  );
  onTestFinished(() => useThreadPopoutStore.setState({ popouts: [] }));
  await page.getByRole("link", { name: "the fix" }).click();
  await vi.waitFor(() => expect(splitTabs()).toContain("#12*"));
  await panelTab("report.md").click();
  await page.getByRole("link", { name: "the vendor notes" }).click();
  await vi.waitFor(() => expect(splitTabs()).toContain("vendor.md*"));
  expect(deskPanel().panel).toBeUndefined();
  // The pop-out's own actions still go to the thread's panel.
  await act(() => useRightPanelStore.getState().open(DESK_REF, "files"));
  expect(deskPanel().panel?.surfaces.map((surface) => surface.kind)).toEqual(["files"]);
});

it("Split: an answer opens the next ask without the last one's links, and the last answer closes the panel on inbox zero (8e 3, 5)", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({
    view: "inbox",
    layout: "split",
    otherOnGitHub: true,
    replySeen: true,
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await askCard().getByRole("link", { name: "the fix" }).click();
  await vi.waitFor(() => expect(splitTabs()).toHaveLength(2));
  await panelTab(/^How much budget/).click();
  await askCard()
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({ inboxItem: "studio/copy" }),
  );
  await expect.element(askCard().getByRole("heading", { name: /Send the launch/ })).toBeVisible();
  expect(splitTabs()).toEqual(["Send the launch note?*"]);
  expect(sentBoardAnswers().map((command) => command.threadId)).toEqual([DESK_THREAD.id]);
  // The digits answer the ask that just opened, as focus came to it.
  await userEvent.keyboard("1");
  await vi.waitFor(() => expect(sentBoardAnswers()).toHaveLength(2));
  await vi.waitFor(() => expect(router.state.location.search).toEqual({}));
  await expectInboxZero(router);
  await vi.waitFor(() => expect(splitPane()).toBeNull());
});

it("Split: arrows only move the highlight, Enter opens and marks read, and Escape goes to the row, then closes (8e 5)", async () => {
  await using env = await mountInbox({ view: "inbox", layout: "split", board: boardWithAsks(3) });
  const { router } = env;
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/a1"));
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/a2"));
  expect(splitPane()).toBeNull();
  expect(unreadRows()).toEqual(["studio/a1", "studio/a2", "studio/a3"]);

  await userEvent.keyboard("{Enter}");
  await expect.element(askCard().getByRole("heading", { name: "Ask number 2?" })).toBeVisible();
  await vi.waitFor(() => expect(unreadRows()).toEqual(["studio/a1", "studio/a3"]));
  await vi.waitFor(() => expect(splitPane()?.contains(document.activeElement)).toBe(true));
  expect(document.activeElement?.tagName).not.toBe("BUTTON");

  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/a2"));
  expect(router.state.location.search).toEqual({ inboxItem: "studio/a2" });
  await expect.element(askCard()).toBeVisible();

  // With the ask still open, arrows highlight another row: no read, no open, no answer by digit.
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/a3"));
  await userEvent.keyboard("1");
  // Its row's buttons are its own too: closing its menu leaves focus on one.
  const more = await rowMenuButton("Ask number 3?");
  await more.click();
  await expect.element(page.getByRole("menu")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(more).toHaveFocus();
  await userEvent.keyboard("1");
  document.querySelector<HTMLElement>('[data-inbox-key="studio/a3"]')!.focus();
  expect(router.state.location.search).toEqual({ inboxItem: "studio/a2" });
  expect(unreadRows()).toEqual(["studio/a1", "studio/a3"]);
  expect(openRows()).toEqual(["studio/a2"]);
  expect(sentBoardAnswers()).toEqual([]);

  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(splitPane()).toBeNull());
  expect(router.state.location.search).toEqual({});
  await vi.waitFor(() => expect(focusedKey()).toMatch(/^studio\/a[23]$/));
  expect(sentBoardAnswers()).toEqual([]);
});

it("Split: a question is answered from the panel's composer, then the same thread's next one opens, and the panel closes with the last (8e 2, 5)", async () => {
  const asking = threadAskingTwice();
  await using env = await mountInbox({
    view: "inbox",
    layout: "split",
    threads: [asking],
    replySeen: true,
    board: { ...BOARD, desks: [] },
  });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
  requestRow(asking)!.click();
  const request = (id: string) => ({ inboxRequest: `${threadKey(asking)}:${id}` });
  await vi.waitFor(() => expect(router.state.location.search).toEqual(request("asking-question")));
  expect(router.state.location.pathname).toBe("/inbox");
  await expect.element(waitingBar()).toMatchTextContent(/Has a question/);
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-question"));
  expect(openRows()).toEqual([request("asking-question").inboxRequest]);
  await page.getByRole("button", { name: /East/ }).first().click();
  await vi.waitFor(() =>
    expect(runtimeResponses().map((command) => [command.threadId, command.requestId])).toEqual([
      [asking.id, "asking-question"],
    ]),
  );
  updateFakeThread(answeredFirst(asking), { detail: true });
  await vi.waitFor(() => expect(router.state.location.search).toEqual(request("asking-later")));
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-later"));
  updateFakeThread(
    {
      ...asking,
      pendingRuntimeRequest: null,
      runtimeRequests: asking.runtimeRequests!.map((entry) => ({
        ...entry,
        status: "resolved" as const,
        resolvedAt: LATER_AT,
      })),
    },
    { detail: true },
  );
  await vi.waitFor(() => expect(router.state.location.search).toEqual({}));
  await expectInboxZero(router);
  await vi.waitFor(() => expect(splitPane()).toBeNull());
});

it("Split: a digit on another row never answers the open question (8e 5)", async () => {
  const asking = threadAskingQuestion();
  await using _env = await mountInbox({
    view: "inbox",
    layout: "split",
    threads: [asking],
    board: { ...BOARD, desks: [] },
  });
  await vi.waitFor(() => expect(requestRow(asking)).not.toBeNull());
  requestRow(asking)!.click();
  await vi.waitFor(() => expect(composerQuestion()).toBe("asking-question"));
  await userEvent.keyboard("{Escape}");
  const askingKey = `${threadKey(asking)}:asking-question`;
  await vi.waitFor(() => expect(focusedKey()).toBe(askingKey));
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => expect(focusedKey()).toBe(threadKey(REPLY_THREAD)));
  await userEvent.keyboard("1");
  // A pick shows at once, before its answer goes out.
  await expect
    .element(page.getByRole("button", { name: /East/ }).first())
    .toHaveAttribute("aria-pressed", "false");
  expect(runtimeResponses()).toEqual([]);
  // On its own row it is.
  await userEvent.keyboard("{ArrowUp}");
  await vi.waitFor(() => expect(focusedKey()).toBe(askingKey));
  await userEvent.keyboard("1");
  await vi.waitFor(() =>
    expect(runtimeResponses().map((command) => command.requestId)).toEqual(["asking-question"]),
  );
});

it("Split: a half-typed secret is still there after its thread's link was in front, or the window narrowed (r2 #1)", async () => {
  closeBoardTabsAfter();
  const secret = threadAskingForSecret("vault-path", "Deploy token", { title: "Ship the fix" });
  await using _env = await mountInbox({
    view: "inbox",
    layout: "split",
    otherOnGitHub: true,
    threads: [secret],
  });
  await vi.waitFor(() => expect(requestRow(secret)).not.toBeNull());
  const key = requestRow(secret)!.dataset.inboxKey!;
  requestRow(secret)!.click();
  const field = () =>
    document.querySelector<HTMLInputElement>('form[data-v2-item-type="secret_request"] input');
  await vi.waitFor(() => expect(document.activeElement).toBe(field()));
  await userEvent.keyboard("half-typed");
  await act(() =>
    useRightPanelStore
      .getState()
      .openPullRequest(inboxAskPanelRef(ENVIRONMENT_ID, "request", key), {
        projectId: OTHER_PROJECT,
        repository: "acme/render",
        number: 12,
      }),
  );
  await vi.waitFor(() => expect(splitTabs()).toEqual(["Asking for a secret", "#12*"]));
  expect(field()).toBeNull();
  await panelTab("Asking for a secret").click();
  await vi.waitFor(() => expect(field()?.value).toBe("half-typed"));
  // The narrow window's panel over the list is another one.
  onTestFinished(() => page.viewport(1400, 900));
  await page.viewport(820, 800);
  await vi.waitFor(() => expect(splitPane()?.closest('[role="dialog"]')).not.toBeNull());
  await vi.waitFor(() => expect(field()?.value).toBe("half-typed"));
  // So does closing the request: only answering it forgets what was typed.
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(splitPane()).toBeNull());
  requestRow(secret)!.click();
  await vi.waitFor(() => expect(field()?.value).toBe("half-typed"));
});

it("Split: an approval opens to its card, never to a decision, and is answered there (8e 2, 5)", async () => {
  const approving = threadWithApprovalCard("split-allow", { title: "Migrate" });
  await using env = await mountInbox({ view: "inbox", layout: "split", threads: [approving] });
  const { router } = env;
  await vi.waitFor(() => expect(requestRow(approving)).not.toBeNull());
  requestRow(approving)!.focus();
  await pressEnter("keyDown");
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({ inboxRequest: requestKey(approving) }),
  );
  await vi.waitFor(() => expect(document.activeElement).toBe(approvalCard()));
  await pressEnter("keyDown", true);
  await pressEnter("keyUp");
  expect(router.state.location.pathname).toBe("/inbox");
  expect(runtimeResponses()).toEqual([]);
  await page.getByRole("button", { name: "Allow once" }).click();
  await vi.waitFor(() =>
    expect(runtimeResponses()).toMatchObject([{ threadId: approving.id, decision: "accept" }]),
  );
});

it("Split: the right panel's own keys maximize, switch and close tabs, and closing the ask's tab closes the ask (8e 5)", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({
    view: "inbox",
    layout: "split",
    otherOnGitHub: true,
    keybindings: [
      { key: "mod+alt+9", command: "rightPanel.toggleMaximized" },
      { key: "mod+alt+8", command: "rightPanel.close" },
    ],
  });
  const { router } = env;
  await mainRow(/How much budget/).click();
  await askCard().getByRole("link", { name: "the fix" }).click();
  await vi.waitFor(() => expect(splitTabs().at(-1)).toBe("#12*"));

  await userEvent.keyboard("{ControlOrMeta>}{Alt>}9{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => expect(mainList().element().closest("[inert]")).not.toBeNull());
  await userEvent.keyboard("{ControlOrMeta>}{Alt>}9{/Alt}{/ControlOrMeta}");
  await vi.waitFor(() => expect(mainList().element().closest("[inert]")).toBeNull());

  // The link's tab closes to the ask, whose own tab closes the ask.
  const closeTab = "{ControlOrMeta>}{Alt>}8{/Alt}{/ControlOrMeta}";
  await userEvent.keyboard(closeTab);
  await expect.element(askCard()).toBeVisible();
  expect(splitTabs()).toEqual(["How much budget should each request hold?*"]);
  await userEvent.keyboard(closeTab);
  await vi.waitFor(() => expect(splitPane()).toBeNull());
  expect(router.state.location.search).toEqual({});

  // The panel's toggle brings the ask back, and closes it again.
  const toggleKey = "{ControlOrMeta>}{Alt>}b{/Alt}{/ControlOrMeta}";
  await userEvent.keyboard(toggleKey);
  await expect.element(askCard().getByRole("heading", { name: /How much budget/ })).toBeVisible();
  await userEvent.keyboard(toggleKey);
  await vi.waitFor(() => expect(splitPane()).toBeNull());
});

it("Split: in a narrow window the ask lies over the list, and Escape puts focus back on its row (8e 2, 5)", async () => {
  await using env = await mountInbox({ view: "inbox", layout: "split" });
  const { router } = env;
  await page.viewport(820, 800);
  onTestFinished(() => page.viewport(1400, 900));
  await mainRow(/How much budget/).click();
  await expect.element(askCard().getByRole("heading", { name: /How much budget/ })).toBeVisible();
  expect(splitPane()?.closest('[role="dialog"]')).not.toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(splitPane()));
  await expect.element(itemEditor()).toBeVisible();
  await userEvent.keyboard(stepNextKey);
  await expect.element(askCard().getByRole("heading", { name: /Send the launch/ })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(splitPane()).toBeNull());
  expect(router.state.location.search).toEqual({});
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/copy"));
});

it("Split: opens closed asks, jobs and asks from links beside their lists (8e 2)", async () => {
  const linker = threadLinking("linker", "[the launch note](t3-board://studio/copy)");
  const [studio, ...others] = BOARD_WITH_DONE.desks;
  await using env = await mountInbox({
    view: "inbox",
    layout: "split",
    threads: [linker],
    board: { ...BOARD_WITH_DONE, desks: [{ ...studio!, runs: RUNS }, ...others] },
  });
  const { router } = env;
  await tab(/^Running/).click();
  await mainRow(/Nightly build/).click();
  await expect.element(page.getByRole("article", { name: "Job" })).toBeVisible();
  expect(splitTabs()).toEqual(["Nightly build*"]);
  expect(openRows()).toEqual([runKey("render/nightly")]);

  await openClosedAsk(router, /Move hosting/);
  await expect.element(closedCard().getByRole("heading", { name: "Move hosting?" })).toBeVisible();
  expect(splitTabs()).toEqual(["Move hosting?*"]);
  await expect.element(mainList()).toBeVisible();

  await act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${linker.id}` }));
  await page.getByRole("link", { name: "the launch note" }).click();
  await expect.element(askCard().getByRole("heading", { name: /Send the launch/ })).toBeVisible();
  expect(router.state.location.pathname).toBe("/inbox");
  expect(openRows()).toEqual(["studio/copy"]);
});

it("switches an open ask between Full and Split at once, showing the same ask (8e 1)", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await mainRow(/How much budget/).click();
  const deskPath = `/${ENVIRONMENT_ID}/${DESK_THREAD.id}`;
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(deskPath));
  expect(splitPane()).toBeNull();

  await act(() => updateForkSettings({ inboxLayout: "split" }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  await expect.element(askCard().getByRole("heading", { name: /How much budget/ })).toBeVisible();
  expect(splitTabs()).toEqual(["How much budget should each request hold?*"]);

  await act(() => updateForkSettings({ inboxLayout: "full" }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(deskPath));
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
  await expect.element(askCard().getByRole("heading", { name: /How much budget/ })).toBeVisible();
  expect(splitPane()).toBeNull();
});

it("Split: answers from the ask's own composer draft, folds its conversation, and Escape there goes back to its row (8e 2, 5)", async () => {
  closeBoardTabsAfter();
  await using env = await mountInbox({ view: "inbox", layout: "split" });
  const { router } = env;
  await act(() => useComposerDraftStore.getState().setPrompt(DESK_REF, "my own note"));
  await mainRow(/Send the launch note\?/).click();
  await expect.element(askCard()).toBeVisible();
  await expect.element(itemEditor()).not.toMatchTextContent("my own note");
  // ⌘G unfolds the thread's conversation over the ask and folds it again.
  const conversationKey = "{ControlOrMeta>}g{/ControlOrMeta}";
  await userEvent.keyboard(conversationKey);
  await expect.element(page.getByRole("button", { name: /^Hide conversation/ })).toBeVisible();
  await expect.element(page.getByText("Answer 0 for desk.")).toBeVisible();
  await userEvent.keyboard(conversationKey);
  await expect.element(page.getByRole("button", { name: /^Show full conversation/ })).toBeVisible();

  await userEvent.click(itemEditor());
  await userEvent.keyboard("1 Ship it");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/copy"));
  expect(sentBoardAnswers()).toEqual([]);
  await expect.element(itemEditor()).toHaveTextContent("1 Ship it");
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([
      { threadId: DESK_THREAD.id, text: "Board copy: 1 Ship it" },
    ]),
  );
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual({ inboxItem: "studio/budget" }),
  );
  expect(readComposerDraftPrompt(DESK_REF)).toBe("my own note");
});

it("Split: a project opens beside its card, steps, keeps its pull request in its own panel, and closes and comes back as an ask does", async () => {
  using _clock = pinProjectsClock();
  await using env = await mountInbox({
    view: "inbox",
    layout: "split",
    threads: [BEACON_THREAD],
    board: boardWithProjects(),
  });
  const { router } = env;
  const toggleKey = "{ControlOrMeta>}{Alt>}b{/Alt}{/ControlOrMeta}";
  await tab(/^Projects/).click();
  await projectCard("Beacon")
    .getByRole("button", { name: /^Beacon/ })
    .click();
  await expect.element(projectTitle("Beacon")).toBeVisible();
  expect(openRows()).toEqual(["studio/Beacon"]);
  await expect.element(projectCard("Beacon")).toBeVisible();
  // Beside it the cards keep the ring, name and pill.
  await expect
    .element(projectCard("Beacon").getByRole("button", { name: /Logo export/ }))
    .not.toBeInTheDocument();
  await expect.element(projectCard("Beacon").getByText("Overdue")).toBeVisible();

  await projectView()
    .getByRole("button", { name: /Logo refresh/ })
    .click();
  await vi.waitFor(() =>
    expect(
      useRightPanelStore
        .getState()
        .byThreadKey[
          scopedThreadKey(inboxAskPanelRef(ENVIRONMENT_ID, "project", "studio/Beacon"))
        ]?.surfaces.map((surface) => surface.kind),
    ).toEqual(["inbox", "pull-request"]),
  );

  await userEvent.keyboard(stepNextKey);
  await expect.element(projectTitle("Cobalt")).toBeVisible();
  expect(openRows()).toEqual(["studio/Cobalt"]);
  // Escape goes to its card, then closes it.
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(focusedKey()).toBe("studio/Cobalt"));
  await expect.element(projectTitle("Cobalt")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(projectView()).not.toBeInTheDocument();
  expect(router.state.location.search).toEqual({ inboxTab: "projects" });
  await userEvent.keyboard(toggleKey);
  await expect.element(projectTitle("Cobalt")).toBeVisible();
  await userEvent.keyboard(toggleKey);
  await expect.element(projectView()).not.toBeInTheDocument();
  await widgetButton("Atlas launch").click();
  await expect.element(projectTitle("Atlas launch")).toBeVisible();
  expect(openRows()).toEqual(["studio/Atlas launch"]);
});

it("Split: Back, Forward and a Space's return bring back the open ask, and a project's ask opens beside the list it is in (8e 2)", async () => {
  using _clock = pinProjectsClock();
  await using env = await mountInbox({
    view: "inbox",
    layout: "split",
    threads: [BEACON_THREAD],
    board: boardWithProjects(),
  });
  const { router } = env;
  await tab(/^Projects/).click();
  await projectCard("Beacon")
    .getByRole("button", { name: /Approve the logo/ })
    .click();
  await expect.element(askCard().getByRole("heading", { name: "Approve the logo?" })).toBeVisible();
  expect(router.state.location.pathname).toBe("/inbox");
  expect(openRows()).toEqual(["studio/logo"]);

  await mainRow(/How much budget/).click();
  await expect.element(askCard().getByRole("heading", { name: /How much budget/ })).toBeVisible();
  await mainRow(/Send the launch/).click();
  await expect.element(askCard().getByRole("heading", { name: /Send the launch/ })).toBeVisible();
  await act(() => router.history.back());
  await expect.element(askCard().getByRole("heading", { name: /How much budget/ })).toBeVisible();
  await act(() => router.history.forward());
  await expect.element(askCard().getByRole("heading", { name: /Send the launch/ })).toBeVisible();

  await spaceDot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(readForkSettings().activeSpaceId).toBe("elsewhere"));
  await expect.element(askCard()).not.toBeInTheDocument();
  await spaceDot(/^Studio/).click();
  await expect.element(askCard().getByRole("heading", { name: /Send the launch/ })).toBeVisible();
  expect(openRows()).toEqual(["studio/copy"]);
});

/** One entry of an ask's history as a desk's Board publishes it. */
const turnEntry = (
  by: "josh" | "bot",
  kind: string,
  text: string,
  minute: number,
  sentAs?: { readonly messageId: string; readonly threadId?: ThreadId },
) => ({
  at: `2026-12-01T15:${String(minute).padStart(2, "0")}:00.000Z`,
  by,
  kind,
  text,
  ...(sentAs === undefined
    ? {}
    : {
        thread: `${ENVIRONMENT_ID}/${sentAs.threadId ?? DESK_THREAD.id}`,
        messageId: sentAs.messageId,
      }),
});

/** Gives an ask of the board a history, as its bots' machine has it now. */
function setTurns(
  board: typeof BOARD,
  id: string,
  turn: "josh" | "bot",
  turns: ReadonlyArray<ReturnType<typeof turnEntry>>,
) {
  Object.assign(
    board.desks[0]!.items.find((item) => item.id === id)!,
    {
      turn,
      turnSince: turns.at(-1)?.at ?? null,
      turns,
      status: turn === "bot" ? "working" : null,
    },
  );
}

const POINTS_REPLY = [
  "6 of your 8 points are done. One needs a pick from you, and I left one out.",
  "- [x] The subtitle says what it does. [See it](https://example.com/subtitle)",
  "- [-] The method paragraph stays, for legal.",
  "- [x] The card example shows the math",
  "- [?] Two versions are ready, and I'd use the photo cards. [See both](https://example.com/both)",
  "- [x] The pay buttons read better",
  "- [x] The footer lines up",
  "- [x] The form keeps what was typed",
  "- [x] The images load at once",
].join("\n");

const askCardRegion = () => page.getByRole("article", { name: "Ask" });
const botTurnLine = () => askCardRegion().getByText("Studio's turn");

it("keeps an ask's turn as its history has it: sent, caught up, answered, and a second round", async () => {
  const board = structuredClone(BOARD);
  setTurns(board, "budget", "josh", []);
  await using env = await mountInbox({ view: "inbox", board });
  const { router } = env;
  // Nothing sent yet: the ask reads and answers in one tap, as without a history.
  await mainRow(/How much budget/).click();
  await expect
    .element(askCardRegion().getByText("Reserve enough for the largest expected request."))
    .toBeVisible();
  expect(document.querySelector("[data-ask-now], [data-ask-answer]")).toBeNull();
  await askCardRegion()
    .getByRole("button", { name: /^Use the maximum/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  const [dispatched] = messageDispatches();
  const first = turnEntry("josh", "message", "Use the maximum", 0, {
    messageId: dispatched!.messageId,
  });
  // Until the bots' machine has it, this Mac's own record holds it, whatever else changes.
  Object.assign(board.desks[0]!.items[0]!, { summary: "The largest request doubled." });
  await refreshBoard();
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(2));
  setTurns(board, "budget", "bot", [first]);
  await refreshBoard();
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(2));

  // From then on only the history counts: the words are the same, and it's back, unread.
  const reply = turnEntry("bot", "reply", "The limit is set. **Watch** it for a day.", 5);
  setTurns(board, "budget", "josh", [first, reply]);
  await refreshBoard();
  await expect.element(tab(/^Needs you/)).toMatchTextContent(chipCount(2));
  await tab(/^Needs you/).click();
  await expect
    .element(mainRow(/How much budget/))
    .toMatchTextContent("The limit is set. Watch it for a day.");
  await expect.element(mainRow(/How much budget/)).not.toMatchTextContent("The largest request");
  await vi.waitFor(() =>
    expect(
      document.querySelector('[data-inbox-key="studio/budget"] [data-inbox-unread]'),
    ).not.toBeNull(),
  );
  await mainRow(/How much budget/).click();
  await expect.element(askCardRegion().getByText("Your turn")).toBeVisible();

  // A second round, typed.
  await itemEditor().click();
  await insertText("Watch it for a week");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(2));
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(2));
  const second = turnEntry("josh", "message", "Watch it for a week", 9, {
    messageId: messageDispatches()[1]!.messageId,
  });
  setTurns(board, "budget", "josh", [
    first,
    reply,
    second,
    turnEntry("bot", "reply", "Nothing failed all week.", 12),
  ]);
  await refreshBoard();
  await tab(/^Needs you/).click();
  await mainRow(/How much budget/).click();
  await expect.element(askCardRegion().getByText("Nothing failed all week.")).toBeVisible();
  await askCardRegion().getByText("Earlier rounds (1)").click();
  await expect
    .element(askCardRegion().getByText("The limit is set.", { exact: false }))
    .toBeVisible();
});

it("opens a returned ask with its bot's reply, what needs the user first, then one tap answers it", async () => {
  const {
    env: mounted,
    thread,
    messageId,
  } = await mountLongAnswer({}, (board, sentAs) =>
    setTurns(board, "budget", "josh", [
      turnEntry("josh", "message", LONG_ANSWER, 0, sentAs),
      turnEntry("bot", "reply", POINTS_REPLY, 22),
    ]),
  );
  await using env = mounted;
  const { router } = env;
  await tab(/^Needs you/).click();
  await expect.element(mainRow(/How much budget/)).toMatchTextContent("6 of your 8 points");
  await mainRow(/How much budget/).click();
  const card = askCardRegion();
  await expect.element(card.getByText("6 of your 8 points", { exact: false })).toBeVisible();
  const text = card.element().textContent!;
  expect(text).not.toMatch(/t3-context|\[\?\]|\[x\]|Changed since/);
  const order = [
    "Your turn",
    "back ",
    "Your message, ",
    "6 of your 8 points",
    "Two versions are ready",
    "The method paragraph stays",
    "The subtitle says",
    "The pay buttons",
    "3 more done",
    "The ask",
    "Requests above the limit fail.",
    "Use the maximum",
    "History",
  ].map((part) => text.indexOf(part));
  expect(order).not.toContain(-1);
  expect(order).toEqual(order.toSorted((a, b) => a - b));
  expect(card.getByText("The footer lines up").query()).toBeNull();
  await card.getByRole("button", { name: "Show", exact: true }).click();
  await expect.element(card.getByText("The images load at once")).toBeVisible();
  await card.getByRole("button", { name: "Show less" }).click();
  expect(card.getByText("The images load at once").query()).toBeNull();
  // Its desk doesn't say what changed, so the ask shows open and unmarked.
  await expect
    .element(card.getByText("Requests above the limit fail.", { exact: false }))
    .toBeVisible();
  expect(document.querySelector("[data-ask-now] [data-slot=badge]")).toBeNull();
  expect(card.getByText(/^Before your/).query()).toBeNull();
  // A phone's width scrolls nothing sideways.
  await page.viewport(390, 900);
  await vi.waitFor(() =>
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth),
  );
  await page.viewport(1400, 900);

  await card.getByRole("link", { name: /^Your message/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`),
  );
  await vi.waitFor(
    () =>
      expect(
        document.querySelector<HTMLElement>("[data-citation-highlighted]")?.dataset
          .assistantCitationSource,
      ).toBe(messageId),
    { timeout: 5_000 },
  );
  expect(page.getByText("The quoted text has changed").query()).toBeNull();
  await act(() => router.navigate({ to: "/inbox" }));
  await mainRow(/How much budget/).click();
  await card.getByRole("button", { name: /^Use the maximum/ }).click();
  await vi.waitFor(() =>
    expect(messageDispatches().map((sent) => sent.text)).toEqual(["Board budget: Use the maximum"]),
  );
});

/** Where each text is on the ask's card, top to bottom; fails for one that isn't there. */
function expectOrder(texts: ReadonlyArray<string>) {
  const shown = askCardRegion().element().textContent!;
  const order = texts.map((text) => shown.indexOf(text));
  expect(order, texts.join(" / ")).not.toContain(-1);
  expect(order).toEqual(order.toSorted((a, b) => a - b));
}
const newTexts = () =>
  askCardRegion()
    .getByRole("group", { name: "New since your message" })
    .elements()
    .map((element) => element.textContent!.trim());

/** Opens the budget ask back with a reply to `message`, as `item` and its `changes` have it. */
async function mountReturned(message: string, item: object, reply: string | null = "It's done.") {
  const board = structuredClone(BOARD);
  setTurns(board, "budget", "josh", [
    turnEntry("josh", "message", "Use the maximum", 0, { messageId: "m0" }),
    turnEntry("bot", "reply", "Set to the maximum.", 2),
    turnEntry("josh", "message", "And soon", 4, { messageId: "m1" }),
    turnEntry("josh", "message", message, 5, { messageId: "m2" }),
    reply === null ? turnEntry("bot", "changed", "", 9) : turnEntry("bot", "reply", reply, 9),
  ]);
  Object.assign(board.desks[0]!.items[0]!, item);
  const env = await mountInbox({ view: "inbox", board });
  await mainRow(/How much budget/).click();
  await expect.element(askCardRegion().getByText("Earlier rounds (1)")).toBeVisible();
  return { env, board };
}
const BEFORE = {
  ask: "How much budget should each request hold?",
  summary: "Reserve enough for the largest expected request.",
  details: "Ask support to raise the limit.",
};

it("opens a mostly rewritten ask under its bot's answer, above the buttons its keys press", async () => {
  const { env: mounted } = await mountReturned("Can you write me the steps?", {
    type: "do",
    summary: "Two steps, five minutes.",
    details: "1. Open the settings\n2. Set the limit",
    changes: { state: "new", before: BEFORE, askNew: false, summaryNew: true },
  });
  await using env = mounted;
  void env;
  expectOrder([
    'You asked: "Can you write me the steps?"',
    "It's done.",
    "What to do",
    "New steps",
    "Two steps, five minutes.",
    "Set the limit",
    "Use the maximum",
    "Before your question",
    "History",
    "Earlier rounds (1)",
  ]);
  expect(newTexts()).toEqual([]);
  expect(askCardRegion().getByText("Original ask").query()).toBeNull();
  const old = askCardRegion().getByText("Ask support to raise the limit.");
  await expect.element(old).not.toBeVisible();
  await askCardRegion().getByText("Before your question").click();
  await expect.element(old).toBeVisible();
  await userEvent.keyboard("2");
  await vi.waitFor(() =>
    expect(messageDispatches().map((sent) => sent.text)).toEqual([
      "Board budget: Add a safety margin",
    ]),
  );
});

const NEW_PARTS = [
  { text: "Open times:\n\n1. Thursday 9 AM\n2. Thursday noon\n", new: false, count: 3 },
  { text: "3. Thursday 4 PM\n   - ring twice\n", new: true, count: 1 },
  { text: "4. Friday 9 AM\n\nSomeone has to be home.\n\n", new: false, count: 2 },
  { text: "See [the list](https://example.com/list).\n\nBring a key.", new: true, count: 2 },
];
const PARTLY_NEW = {
  details: NEW_PARTS.map((part) => part.text).join(""),
  changes: { state: "some", before: BEFORE, askNew: false, summaryNew: true, parts: NEW_PARTS },
};

it("marks the new parts of a returned ask, keeping its numbers, and shows it whole when they can't stand alone", async () => {
  const { env: mounted, board } = await mountReturned("Any later times.", PARTLY_NEW);
  await using env = mounted;
  void env;
  expectOrder(['You wrote: "Any later times."', "It's done.", "The ask", "4 changes", "Use the"]);
  expect(newTexts()).toEqual([
    "Reserve enough for the largest expected request.",
    expect.stringMatching(/^Thursday 4 PM\s*ring twice$/),
    expect.stringMatching(/^See the list\.\s*Bring a key\.$/),
  ]);
  expect(
    [...document.querySelectorAll<HTMLOListElement>("[data-ask-now] ol")].map((list) => list.start),
  ).toEqual([1, 3, 4]);
  await expect
    .element(askCardRegion().getByRole("link", { name: "the list" }))
    .toHaveAttribute("href", "https://example.com/list");
  await expect.element(askCardRegion().getByText("Before your message")).toBeVisible();

  // The link's address is in another part, so the details render as one and unmarked.
  const tied = [
    { text: "See [the list][1].\n\n", new: true, count: 1 },
    { text: "Bring a key.\n\n[1]: https://example.com/list", new: false, count: 2 },
  ];
  const changes = { ...PARTLY_NEW.changes, summaryNew: false };
  const budget = board.desks[0]!.items[0]!;
  Object.assign(budget, {
    details: tied.map((part) => part.text).join(""),
    changes: { ...changes, parts: tied },
  });
  await refreshBoard();
  await expect.element(askCardRegion().getByText("1 change", { exact: true })).toBeVisible();
  await expect
    .element(askCardRegion().getByRole("link", { name: "the list" }))
    .toHaveAttribute("href", "https://example.com/list");
  expect(newTexts()).toEqual([]);

  // Nothing new to mark: text only came out, or only the title changed.
  const kept = [{ text: "Bring a key.", new: false, count: 1 }];
  Object.assign(budget, { details: "Bring a key.", changes: { ...changes, parts: kept } });
  await refreshBoard();
  await expect.element(askCardRegion().getByText("Shortened")).toBeVisible();
  Object.assign(budget, { changes: { ...changes, askNew: true, parts: kept } });
  await refreshBoard();
  await expect.element(askCardRegion().getByText("New title")).toBeVisible();
});

it("cites across the new and old parts of a returned ask", async () => {
  const { env: mounted } = await mountReturned("Any later times.", PARTLY_NEW);
  await using env = mounted;
  void env;
  dragSelect(askCardRegion().element(), "Thursday noon", "Friday");
  await citeButton().click();
  await userEvent.keyboard("{Enter}");
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{End}{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  const [sent] = messageDispatches() as ReadonlyArray<{ readonly text: string }>;
  const [quote] = collectAssistantCitations(sent!.text);
  expect(quote?.citation.text.split(/\s*\n\s*/)).toEqual([
    "Thursday noon",
    "Thursday 4 PM",
    "ring twice",
    "Friday",
  ]);
});

it("folds a returned ask that reads the same under its buttons, with a reply or without", async () => {
  const { env: mounted, board } = await mountReturned("Is that all?", {
    changes: { state: "same" },
  });
  await using env = mounted;
  void env;
  expectOrder([
    'You asked: "Is that all?"',
    "It's done.",
    "Use the maximum",
    "The ask (unchanged)",
    "History",
    "Earlier rounds (1)",
  ]);
  expect(document.querySelector("[data-ask-now]")).toBeNull();
  const summary = askCardRegion().getByText("Reserve enough for the largest expected request.");
  await expect.element(summary).not.toBeVisible();
  await askCardRegion().getByText("The ask (unchanged)").click();
  await expect.element(summary).toBeVisible();

  setTurns(board, "budget", "josh", [
    turnEntry("josh", "message", "Is that all?", 5, { messageId: "m2" }),
    turnEntry("bot", "changed", "", 9),
  ]);
  await refreshBoard();
  await expect.element(returnedNote()).toMatchTextContent(/^Bot worked on it after you answered/);
  expect(document.querySelector("[data-ask-answer], [data-ask-now]")).toBeNull();
});

it("shows an answer from another device while its bot has it, over what this Mac last sent", async () => {
  const board = structuredClone(BOARD);
  setTurns(board, "budget", "bot", [
    turnEntry("josh", "message", "Add a safety margin", 0, { messageId: "mac" }),
    turnEntry("bot", "changed", "", 2),
    turnEntry("josh", "message", LONG_ANSWER, 4, { messageId: "phone-1" }),
    turnEntry("bot", "working", "Measuring the **largest** requests", 5),
    turnEntry("josh", "message", "and one more thing", 6, { messageId: "phone-2" }),
  ]);
  await using env = await mountInbox({
    view: "inbox",
    board,
    sentAnswers: {
      "studio/budget": {
        ...sentAnswer(
          "How much budget should each request hold?",
          "Add a safety margin",
          "2026-12-01T15:00:00.000Z",
        ),
        messageId: "mac",
      },
    },
  });
  await tab(/^Running/).click();
  await mainRow(/How much budget/).click();
  await expect.element(botTurnLine()).toBeVisible();
  const card = document.querySelector("[data-fork-inbox-card]")!;
  await vi.waitFor(() => expect(card.textContent).toContain("Measuring the largest requests"));
  const sent = askCardRegion().getByRole("list", { name: "What you sent" }).first();
  await vi.waitFor(() => expect(sent.getByRole("listitem").elements()).toHaveLength(2));
  await expect
    .element(sent.getByRole("listitem").first())
    .toMatchTextContent(/^You, .*\d.*: short flow: .* \[image\] 1\. The step/);
  for (const line of sent.getByRole("listitem").elements()) {
    expect(line.getBoundingClientRect().height).toBeLessThan(20);
  }
  expect(card.textContent).not.toContain("t3-context");
  expect(askCardRegion().getByRole("group", { name: "Answers" }).query()).toBeNull();
  // The composer still takes a follow-up.
  await vi.waitFor(() => expect(answerBanner()?.textContent).toMatch(/^Following up on:/));

  // Handed back with no reply: the one-line note, from the history.
  setTurns(board, "budget", "josh", [
    turnEntry("josh", "message", LONG_ANSWER, 4, { messageId: "phone-1" }),
    turnEntry("bot", "changed", "", 9),
  ]);
  await refreshBoard();
  await tab(/^Needs you/).click();
  await mainRow(/How much budget/).click();
  await expect
    .element(returnedNote())
    .toMatchTextContent(/^Changed since you answered .*\d.*: "short flow/);
  await expect
    .element(askCardRegion().getByText("Reserve enough for the largest expected request."))
    .toBeVisible();
  expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});

it("shows a closed ask's rounds from its history, whichever device answered it", async () => {
  const closed = {
    id: "logo",
    ask: "Pick the logo",
    type: "decide",
    thread: DESK_LINK,
    closedAt: "2099-01-02T10:00:00-06:00",
    turns: [
      turnEntry("josh", "message", "Make it rounder", 0, { messageId: "phone-1" }),
      turnEntry("bot", "reply", "It's rounder.\n- [x] Corners\n- [?] Pick a color", 4),
      turnEntry("josh", "message", "Blue", 6, { messageId: "phone-2" }),
    ],
  };
  const board = { ...BOARD, desks: [{ ...BOARD.desks[0]!, done: [closed] }] };
  await using env = await mountInbox({ view: "inbox", board });
  await openClosedAsk(env.router, /Pick the logo/);
  const rounds = closedCard().getByRole("region", { name: "Rounds" });
  await expect
    .element(rounds)
    .toMatchTextContent(/Make it rounder.*It's rounder\..*Pick a color.*Corners.*Blue/s);
  await expect.element(page.getByRole("button", { name: "Show in thread" })).toBeVisible();
  expect(closedCard().getByRole("region", { name: "Your answer" }).query()).toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.element(mainRow(/Pick the logo/)).toMatchTextContent("You answered: Blue");
});

it("names each ask a sent message answers in the chat, and copies the message as sent", async () => {
  const text = "Board budget: Use the maximum\nfor a week\n\nBoard copy: Hold\n\nBoard gone: No";
  const history = threadWithHistory("named", 2);
  const thread: FakeThread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "user_message"
        ? { ...item, text: item.messageId === "named-user-0" ? text : "Board gone: Yes" }
        : item.type === "assistant_message" && item.messageId === "named-assistant-1"
          ? { ...item, text: "[Budget](t3-board://studio/budget)" }
          : item,
    ),
  };
  const board = structuredClone(BOARD);
  setTurns(board, "budget", "josh", [
    turnEntry("josh", "message", "Use the maximum", 0, {
      messageId: "named-user-0",
      threadId: thread.id,
    }),
    turnEntry("bot", "reply", "Set for a week.\n- [x] The limit", 5),
  ]);
  await using env = await mountInbox({ view: "threads", board, threads: [thread] });
  const { router } = env;
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
    }),
  );
  const link = page.getByRole("link", { name: /^Open the ask How much budget/ });
  await expect.element(link).toBeVisible();
  const bubble = link.element().closest<HTMLElement>("[data-user-message-body]")!;
  expect(bubble.innerText.replace(/\s+/g, " ")).toBe(
    "How much budget should each request hold? Use the maximum for a week Send the launch note? Hold Board gone: No",
  );
  // An ask the Board doesn't list keeps the text as sent.
  await expect.element(page.getByText("Board gone: Yes")).toBeVisible();
  document.getSelection()!.selectAllChildren(bubble);
  expect(
    chatMarkdownClipboardPayload(document.getSelection()!)?.text.replace(/\n+/g, "\n"),
  ).toMatch(/^Board budget:\s*Use the maximum\nfor a week\nBoard copy:\s*Hold\nBoard gone: No$/);
  // The live card says what its bot answered, folded or not.
  const card = page.elementLocator(document.querySelector("[data-fork-board-card]")!);
  await expect.element(card).toMatchTextContent("Set for a week.");
  await link.click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
});

const LONG_LABELS = [
  "Use the maximum the largest request has ever needed and warn at ninety percent of it",
  "Add a safety margin on top of the average and look again after a week of real traffic",
  "Leave it alone",
];

/** The budget ask with enough text to reach the composer, its answers long ones. */
const longAskBoard = () => {
  const board = structuredClone(BOARD);
  Object.assign(board.desks[0]!.items[0]!, {
    details: Array.from({ length: 22 }, (_, line) => `Point ${line} of the long ask.`).join("\n\n"),
    options: LONG_LABELS,
  });
  return board;
};
const latestAskBar = () => page.getByRole("region", { name: "Latest ask" });
const askPane = () => document.querySelector<HTMLElement>("[data-fork-inbox-pane]")!;
const cardAnswers = () =>
  document.querySelector<HTMLElement>("[data-fork-inbox-card] [data-ask-answers]")!;
const composerTop = () =>
  document.querySelector("[data-chat-composer-overlay]")!.getBoundingClientRect().top;
const cardAnswersShown = () => {
  const box = cardAnswers().getBoundingClientRect();
  return box.bottom <= composerTop() + 1 && box.top >= askPane().getBoundingClientRect().top - 1;
};

it("shows the Latest ask bar while any of the answers sit behind the composer, and none once they clear it", async () => {
  await page.viewport(1400, 900);
  await using env = await mountInbox({ view: "inbox", board: longAskBoard() });
  await mainRow(/How much budget/).click();
  await expect.element(latestAskBar()).toBeVisible();
  expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
  /** Scrolls until `edge` of the answers is `by` pixels under the composer's top. */
  const place = (edge: "top" | "bottom", by: number) => {
    askPane().scrollTop += cardAnswers().getBoundingClientRect()[edge] - composerTop() - by;
    expect(cardAnswers().getBoundingClientRect()[edge] - composerTop()).toBeCloseTo(by, -1);
  };
  place("bottom", -2);
  await vi.waitFor(() => expect(latestAskBar().query()).toBeNull());
  // Behind the composer but on the screen, all of them, then only their last line.
  place("top", 4);
  expect(cardAnswers().getBoundingClientRect().bottom).toBeLessThan(window.innerHeight);
  await expect.element(latestAskBar()).toBeVisible();
  place("bottom", -2);
  await vi.waitFor(() => expect(latestAskBar().query()).toBeNull());
  place("bottom", 12);
  await expect.element(latestAskBar()).toBeVisible();
});

it("keeps the Latest ask bar to one line: cut answers where they fit, else a button to the card's", async () => {
  await page.viewport(1400, 900);
  await using env = await mountInbox({ view: "inbox", board: longAskBoard() });
  const { router } = env;
  await mainRow(/How much budget/).click();
  const bar = latestAskBar();
  await expect.element(bar).toBeVisible();
  const height = () => bar.element().getBoundingClientRect().height;
  const answers = bar.getByRole("button", { name: /^Answers$/ });
  const first = bar.getByRole("button", { name: /^Use the maximum/ });
  await expect.element(first).toBeVisible();
  // Hidden by its display, so not there by its role.
  expect(answers.query()).toBeNull();
  expect(height()).toBeLessThan(48);
  const label = first.element().querySelector("span")!;
  expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
  // The long ones give way before a short one does.
  const short = bar.getByRole("button", { name: /^Leave it alone/ }).element();
  expect(short.querySelector("span")!.scrollWidth).toBe(short.querySelector("span")!.clientWidth);
  await userEvent.hover(first);
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="tooltip-popup"]')?.textContent).toBe(LONG_LABELS[0]),
  );
  await userEvent.unhover(first);

  await page.viewport(420, 900);
  await expect.element(answers).toBeVisible();
  expect(first.query()).toBeNull();
  expect(height()).toBeLessThan(48);
  expect(bar.element().scrollWidth).toBeLessThanOrEqual(bar.element().clientWidth);
  await answers.click();
  await vi.waitFor(() => expect(cardAnswersShown()).toBe(true));
  // Focus on the group, so a second Space or a held Enter answers nothing (Deep Review r1 #3).
  expect(document.activeElement).toBe(cardAnswers());
  await userEvent.keyboard(" ");
  expect(messageDispatches()).toEqual([]);
  cardAnswers().focus();
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement?.getAttribute("data-board-option")).toBe("1");
  await vi.waitFor(() => expect(latestAskBar().query()).toBeNull());
  // On the card a long answer starts at its button's left, beside a menu half as tall as it is.
  const [button, menu] = [...cardAnswers().querySelectorAll("button")].map((node) => node);
  const [wide, tall] = [button!, menu!].map((node) => node.getBoundingClientRect());
  expect(wide!.height).toBeGreaterThan(40);
  expect(tall!.height).toBe(wide!.height);
  expect(getComputedStyle(button!.querySelector("span")!).textAlign).toBe("start");

  // Under its thread's conversation too, and the answer keys act while the bar stands in.
  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await vi.waitFor(() => expect(askPane()).toBeNull());
  await expect.element(answers).toBeVisible();
  await answers.click();
  await vi.waitFor(() =>
    expect(cardAnswers().getBoundingClientRect().bottom).toBeLessThanOrEqual(composerTop() + 1),
  );
  expect(document.activeElement).toBe(cardAnswers());
  await userEvent.keyboard("3");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([{ text: "Board budget: Leave it alone" }]),
  );
  expect(router.state.location.search).not.toMatchObject({ inboxItem: "studio/budget" });
});

it("keeps the timeline under a folded ask out of reach, but not the composer or the Latest ask bar", async () => {
  await page.viewport(1400, 900);
  await using _env = await mountInbox({ view: "inbox", board: longAskBoard() });
  await mainRow(/How much budget/).click();
  const timeline = () => document.querySelector<HTMLElement>(".messages-timeline-scroll")!;
  const composer = () => document.querySelector<HTMLElement>("[data-chat-composer-overlay]")!;
  await vi.waitFor(() =>
    expect(timeline().textContent).toContain(`Answer 0 for ${DESK_THREAD.id}.`),
  );
  await expect.element(latestAskBar()).toBeVisible();
  await expect.element(itemEditor()).toBeVisible();
  const spoken = document.querySelector('[data-workspace-area="conversation"] > [aria-live]')!;
  expect(getComputedStyle(spoken).visibility).toBe("visible");
  const reach = async () => {
    document.querySelector<HTMLElement>('[data-workspace-area="conversation"]')!.focus();
    let tabbed = false;
    for (let presses = 0; presses < 60 && !composer().contains(document.activeElement); presses++) {
      await userEvent.keyboard("{Tab}");
      tabbed ||= timeline().contains(document.activeElement);
    }
    return {
      visibility: getComputedStyle(timeline()).visibility,
      laidOut: timeline().checkVisibility(),
      buttonsByRole: page.elementLocator(timeline()).getByRole("button").elements().length > 0,
      tabbed,
      tabGetsToComposer: composer().contains(document.activeElement),
    };
  };
  expect(await reach()).toEqual({
    visibility: "hidden",
    laidOut: false,
    buttonsByRole: false,
    tabbed: false,
    tabGetsToComposer: true,
  });

  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await vi.waitFor(() => expect(askPane()).toBeNull());
  expect(await reach()).toEqual({
    visibility: "visible",
    laidOut: true,
    buttonsByRole: true,
    tabbed: true,
    tabGetsToComposer: true,
  });
});

it("says no board is connected, not inbox zero, when there is none to have read", async () => {
  await using env = await mountInbox({ view: "inbox", board: null, replySeen: true });
  await expect.element(page.getByText("No board is connected")).toBeVisible();
  expect(page.getByRole("heading", { name: "Inbox zero" }).query()).toBeNull();
  await page.getByRole("button", { name: "Connect board" }).click();
  await vi.waitFor(() => expect(env.router.state.location.pathname).toBe("/settings/labs"));
});

const GONE_NOTICE = "This ask is unavailable";
const UNREAD_NOTICE = "Couldn't open this ask";
it.each([
  {
    name: "says so for an ask that's gone",
    askId: "nope",
    lands: {},
    errors: [],
    said: [GONE_NOTICE, GONE_NOTICE],
  },
  {
    name: "opens a lately closed one with no notice",
    askId: "logo",
    lands: { inboxTab: "closed", inboxClosed: "studio/logo" },
    errors: [],
    said: [],
  },
  {
    name: "never says one is gone while its desk has a file that can't be read",
    askId: "unread",
    lands: {},
    errors: ["unread.md: no frontmatter block"],
    said: [UNREAD_NOTICE],
  },
])("a link to an ask $name, from a chat or an address", async ({ askId, lands, errors, said }) => {
  const history = threadWithHistory("ask-linker", 1);
  const linker: FakeThread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, text: `See [that ask](t3-board://studio/${askId}).` }
        : item,
    ),
  };
  const desk = BOARD.desks[0]!;
  const done = [
    { id: "logo", ask: "Pick the logo", type: "decide", closedAt: "2099-01-02T10:00:00-06:00" },
  ];
  await using env = await mountInbox({
    view: "threads",
    threads: [linker],
    board: { ...BOARD, desks: [{ ...desk, done, errors }] },
  });
  const { router } = env;
  await act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${linker.id}` }));
  await page.getByText("that ask").click();
  await vi.waitFor(() => expect(router.state.location.search).toEqual(lands));
  const notices = () =>
    [GONE_NOTICE, UNREAD_NOTICE].flatMap((notice) =>
      page
        .getByText(notice)
        .elements()
        .map(() => notice),
    );
  await vi.waitFor(() => expect(notices()).toEqual(said.slice(0, 1)));
  const address = { inboxItem: `studio/${askId}` };
  await act(() => router.navigate({ to: "/inbox", search: address }));
  // An address keeps its ask while its Board can't say, and opens it once it can.
  await vi.waitFor(() =>
    expect(router.state.location.search).toEqual(errors.length > 0 ? address : lands),
  );
  await vi.waitFor(() => expect(notices()).toEqual(said));
});

/** A thread a bot started that the user never wrote in, from a machine this one doesn't know. */
const botThread = (
  name: string,
  title: string,
  { shell, ...extra }: Partial<FakeThread> = {},
): FakeThread => ({
  ...threadWithHistory(name, 1),
  ...extra,
  title,
  shell: { createdBy: "agent", creationSource: "mcp", ...shell },
});
const at = (iso: string) => DateTime.makeUnsafe(iso);
const threadRow = (thread: FakeThread) =>
  document.querySelector(`[data-sidebar-row="${threadKey(thread)}"]`);
const lanesWorking = () => runningList().getByRole("region", { name: "Lanes working" });
const lanesFinished = () => runningList().getByRole("region", { name: "Finished, with the bot" });
const keysOf = (threads: ReadonlyArray<FakeThread>) => threads.map(threadKey);

it("lists bots' threads in Running, not Threads, unless the user pinned, moved, wrote in or is pointed at one", async () => {
  const working = botThread("lane-working", "Fix the export", {
    working: "running",
    launchedBy: DESK_THREAD.id,
  });
  const failed = botThread("lane-failed", "Retry the upload", { shell: { status: "failed" } });
  const digest = botThread("lane-digest", "Chief · inbox digest", {
    activeAt: "2026-03-17T19:50:00.000Z",
  });
  const older = botThread("lane-older", "Desk · wake", { activeAt: "2026-03-17T19:10:00.000Z" });
  const snoozed = botThread("lane-snoozed", "Check the invoice", {
    activeAt: "2026-03-17T19:55:00.000Z",
    shell: {
      snoozedAt: at("2026-03-17T19:00:00.000Z"),
      snoozedUntil: at("2099-01-01T00:00:00.000Z"),
    },
  });
  const pinned = botThread("lane-pinned", "Pinned report", {
    shell: { pinnedAt: at("2026-03-17T19:00:00.000Z") },
  });
  const pointed = botThread("lane-pointed", "👉 Pick a logo");
  const wrote = botThread("lane-wrote", "Joined lane", {
    shell: { latestUserAuthoredMessageAt: at("2026-03-17T19:00:00.000Z") },
  });
  const lanes = [working, failed, digest, older, snoozed];
  const kept = [pinned, pointed, wrote];
  await using env = await mountInbox({ threads: [...lanes, ...kept] });
  const { router } = env;
  await vi.waitFor(() => expect(threadRow(DESK_THREAD)).not.toBeNull());
  expect(kept.map((thread) => threadRow(thread) !== null)).toEqual([true, true, true]);
  expect(lanes.map((thread) => threadRow(thread) !== null)).toEqual(lanes.map(() => false));

  // The answered ask and the working lane count; the finished ones don't.
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(2));
  await tab(/^Running/).click();
  await vi.waitFor(() =>
    expect(rowKeys(runningList())).toEqual([
      "studio/deploy",
      ...keysOf([working, failed, digest, older, snoozed]),
    ]),
  );
  expect(rowKeys(lanesWorking())).toEqual(keysOf([working]));
  await expect.element(mainRow(/Fix the export/)).toMatchTextContent(/Working/);
  await expect.element(mainRow(/Retry the upload/)).toMatchTextContent(/Failed/);
  await expect.element(mainRow(/inbox digest/)).toMatchTextContent(/Finished/);
  await expect.element(mainRow(/Check the invoice/)).toMatchTextContent(/Snoozed/);

  // Settling one from elsewhere takes it off Running.
  updateFakeThread({ ...older, settledAt: "2026-03-17T19:30:00.000Z" });
  await vi.waitFor(() => expect(rowKeys(lanesFinished())).toHaveLength(3));

  // A row opens its thread, which works with no row: back returns to Running.
  await mainRow(/Fix the export/).click();
  const path = `/${ENVIRONMENT_ID}/${working.id}`;
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(path));
  await expect.element(page.getByText("Fix the export").first()).toBeVisible();
  expect(threadRow(working)).toBeNull();
  await act(() => router.history.back());
  await expect.element(page.getByRole("heading", { level: 1, name: "Running" })).toBeVisible();

  // Moved to the main sidebar, one has a row there and none here.
  await mainRow(/inbox digest/).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to main sidebar" }).click();
  await vi.waitFor(() => expect(threadRow(digest)).not.toBeNull());
  await vi.waitFor(() => expect(rowKeys(lanesFinished())).toEqual(keysOf([failed, snoozed])));

  // Search finds the ones with no row.
  await userEvent.click(page.getByRole("combobox", { name: "Search threads" }));
  await insertText("Retry the upload");
  await expect.element(page.getByRole("option", { name: /Retry the upload/ })).toBeVisible();
});

it("steps to the next thread and back from an open lane that has no row", async () => {
  const lane = botThread("lane-open", "Fix the export", { working: "running" });
  await using env = await mountInbox({
    threads: [lane],
    keybindings: [{ key: "mod+shift+]", command: "thread.next" }],
  });
  const { router } = env;
  await vi.waitFor(() => expect(threadRow(DESK_THREAD)).not.toBeNull());
  await act(() =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: lane.id },
    }),
  );
  await expect.element(page.getByText("Fix the export").first()).toBeVisible();
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}]{/Shift}{/ControlOrMeta}");
  const first = document.querySelector<HTMLElement>("[data-sidebar-row]")!.dataset.sidebarRow!;
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${first.replace(":", "/")}`),
  );
});

it("lists a lane once: a waiting one under Needs you, a job's owner and an answered ask's thread as those", async () => {
  const owner = botThread("lane-owner", "Nightly lane", { working: "running" });
  const asked = botThread("lane-asked", "Deploy lane", { working: "running" });
  const between = botThread("lane-between", "Banner lane");
  const waiting: FakeThread = {
    ...botThread("lane-waiting", "Approve the push", { working: "waiting" }),
    pendingRuntimeRequest: {
      id: RuntimeRequestId.make("lane-waiting-approval"),
      kind: "command",
      createdAt: REQUEST_AT,
    },
  };
  const link = (thread: FakeThread) => `t3-thread://v2/${ENVIRONMENT_ID}/${thread.id}`;
  const desk = BOARD.desks[0]!;
  const threads: Readonly<Record<string, FakeThread>> = { deploy: asked, budget: between };
  await using _env = await mountInbox({
    view: "inbox",
    threads: [owner, asked, between, waiting],
    board: {
      ...BOARD,
      desks: [
        {
          ...desk,
          items: desk.items.map((item) =>
            threads[item.id] ? { ...item, thread: link(threads[item.id]!) } : item,
          ),
          runs: [fakeBoardRun("render/nightly", owner.id)],
        },
      ],
    },
  });
  await vi.waitFor(() => expect(requestRow(waiting)).not.toBeNull());
  // The job and the ask; their threads aren't counted again.
  await expect.element(tab(/^Running/)).toMatchTextContent(chipCount(2));
  await tab(/^Running/).click();
  await vi.waitFor(() =>
    expect(rowKeys(runningList())).toEqual([runKey("render/nightly"), "studio/deploy"]),
  );
});

it("lists a failed lane beside the job, answered ask or open ask it belongs to (Deep Review r1 #5, #6)", async () => {
  const failed = (name: string, title: string) =>
    botThread(name, title, { shell: { status: "failed" } });
  const owner = failed("lane-owner", "Nightly lane");
  const asked = failed("lane-asked", "Deploy lane");
  const waited = failed("lane-between", "Budget lane");
  const link = (thread: FakeThread) => `t3-thread://v2/${ENVIRONMENT_ID}/${thread.id}`;
  const desk = BOARD.desks[0]!;
  const threads: Readonly<Record<string, FakeThread>> = { deploy: asked, budget: waited };
  await using _env = await mountInbox({
    view: "inbox",
    threads: [owner, asked, waited],
    board: {
      ...BOARD,
      desks: [
        {
          ...desk,
          items: desk.items.map((item) =>
            threads[item.id] ? { ...item, thread: link(threads[item.id]!) } : item,
          ),
          runs: [fakeBoardRun("render/nightly", owner.id)],
        },
      ],
    },
  });
  await expect.element(mainRow(/How much budget/)).toBeVisible();
  await tab(/^Running/).click();
  await vi.waitFor(() =>
    expect(rowKeys(lanesFinished()).toSorted()).toEqual(keysOf([asked, waited, owner])),
  );
  await expect.element(mainRow(/Budget lane/)).toMatchTextContent(/Failed/);
  expect(rowKeys(runningList()).slice(0, 2)).toEqual([runKey("render/nightly"), "studio/deploy"]);
});

it("folds a long lane group behind N more, and searches all of it", async () => {
  const lanes = Array.from({ length: 8 }, (_, index) =>
    botThread(`lane-${index}`, `Report ${index}`, {
      activeAt: `2026-03-17T19:${50 - index}:00.000Z`,
    }),
  );
  await using _env = await mountInbox({ view: "inbox", threads: lanes });
  await tab(/^Running/).click();
  await vi.waitFor(() => expect(rowKeys(lanesFinished())).toEqual(keysOf(lanes.slice(0, 5))));
  expect(lanesFinished().query()?.textContent).toMatch(/^Finished, with the bot8/);
  await runningList()
    .getByRole("button", { name: /^3 more/ })
    .click();
  await vi.waitFor(() => expect(rowKeys(lanesFinished())).toEqual(keysOf(lanes)));
  await runningList()
    .getByRole("button", { name: /^Show fewer/ })
    .click();
  await vi.waitFor(() => expect(rowKeys(lanesFinished())).toHaveLength(5));
  await userEvent.click(searchField());
  await insertText("Report 7");
  await vi.waitFor(() => expect(rowKeys(runningList())).toEqual(keysOf(lanes.slice(7))));
});

it("keeps a bot's report in the sidebar with Inbox mode off", async () => {
  const digest = botThread("lane-digest", "Chief · inbox digest");
  await using _env = await mountInbox({ threads: [digest], spacesOff: true });
  await vi.waitFor(() => expect(threadRow(digest)).not.toBeNull());
});

/** A thread whose last run failed with `message`, which its chat shows as an error row. */
function threadWithError(name: string, message: string, turns = 1): FakeThread {
  const thread = threadWithHistory(name, turns);
  const run = { ...thread.runs.at(-1)!, status: "failed" as const };
  return {
    ...thread,
    runs: [...thread.runs.slice(0, -1), run],
    items: [
      ...thread.items,
      {
        id: TurnItemId.make(`${name}-error`),
        threadId: thread.id,
        runId: run.id,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: turns * 2,
        status: "failed",
        title: null,
        startedAt: REQUEST_AT,
        completedAt: REQUEST_AT,
        updatedAt: REQUEST_AT,
        type: "error",
        failure: { class: "transport_error", message, code: null, retryable: true },
      },
    ],
  };
}

const errorRow = () => document.querySelector<HTMLElement>('[data-v2-item-type="error"]');
const openThread = (router: { navigate: (to: { to: "/" }) => unknown }, thread: FakeThread) =>
  act(() => router.navigate({ to: `/${ENVIRONMENT_ID}/${thread.id}` as "/" }));

it("shows a thread's error once: in its row while on screen, else in the status pill", async () => {
  const message = "stream disconnected before completion";
  const failed = threadWithError("failed", message, 12);
  await using env = await mountInbox({ threads: [failed], spacesOff: true });
  await openThread(env.router, failed);
  await vi.waitFor(() => expect(errorRow()).not.toBeNull());
  expect(statusPill()).toBeNull();
  const scrollBy = (y: number) =>
    userEvent.wheel(page.getByLabelText(/^Conversation/).first(), { delta: { y } });
  await scrollBy(-4000);
  await vi.waitFor(() => expect(statusPill()?.textContent).toContain(message));
  await scrollBy(8000);
  await vi.waitFor(() => expect(statusPill()).toBeNull());
  const seen = page.getByText(message).elements();
  expect(seen.filter((element) => element.closest("[aria-live]") === null)).toHaveLength(1);

  await scrollBy(-4000);
  await vi.waitFor(() => expect(statusPill()).not.toBeNull());
  await page.getByRole("button", { name: "Dismiss error" }).click();
  await vi.waitFor(() => expect(statusPill()).toBeNull());
});

it("says an error once when the agent's last message has its words, as Claude's does", async () => {
  const message = "API Error: 400 unknown model";
  const thread = threadWithError("failed-told", message);
  const told = thread.items.findLast((item) => item.type === "assistant_message")!;
  const failed: FakeThread = {
    ...thread,
    items: thread.items.map((item) =>
      item.id === told.id && item.type === "assistant_message" ? { ...item, text: message } : item,
    ),
  };
  await using env = await mountInbox({ threads: [failed], spacesOff: true });
  await openThread(env.router, failed);
  await vi.waitFor(() => expect(errorRow()?.textContent).toContain("Provider error"));
  const seen = () =>
    page
      .getByText(message)
      .elements()
      .filter((element) => element.closest("[aria-live]") === null);
  await vi.waitFor(() => expect(seen()).toHaveLength(1));
  expect(errorRow()!.textContent).not.toContain(message);

  // A later reply folds that message away, so the row says it again: here in a run of its own, as
  // when a delegate the failed turn started finishes and wakes the thread.
  const woken = { ...failed.runs.at(-1)!, id: RunId.make("failed-told-woken"), ordinal: 2 };
  updateFakeThread(
    {
      ...failed,
      runs: [...failed.runs, { ...woken, status: "completed" }],
      items: [
        ...failed.items,
        {
          ...told,
          id: TurnItemId.make("failed-told-later"),
          messageId: MessageId.make("failed-told-later"),
          runId: woken.id,
          text: "The delegate is done.",
          ordinal: 9,
        } as typeof told,
      ],
    },
    { detail: true },
  );
  await vi.waitFor(() => expect(errorRow()?.textContent).toContain(message));
});

it("shows a newer error in the status pill though an older one's row is on screen", async () => {
  const failed: FakeThread = {
    ...threadWithError("failed-twice", "stream disconnected before completion"),
    sessionError: "the provider process exited",
  };
  await using env = await mountInbox({ threads: [failed], spacesOff: true });
  await openThread(env.router, failed);
  await vi.waitFor(() => expect(errorRow()).not.toBeNull());
  await vi.waitFor(() =>
    expect(statusPill()?.textContent).toContain("the provider process exited"),
  );
});

it("shows one request at a time in the status pill, keeping a typed secret through a step, a fold and a thread switch", async () => {
  const asked = threadAskingForSecret("pill-both", "Deploy token", { title: "Ship the fix" });
  const approving = threadWithApprovalCard("pill-both");
  const both: FakeThread = {
    ...asked,
    items: [
      ...asked.items,
      { ...approving.items.at(-1)!, ordinal: 3, startedAt: LATER_AT, updatedAt: LATER_AT },
    ],
    runtimeRequests: [{ ...approving.runtimeRequests![0]!, createdAt: LATER_AT }],
  };
  const other = threadWithHistory("pill-other", 1);
  await using env = await mountInbox({ threads: [both, other], spacesOff: true });
  await openThread(env.router, both);
  const field = () =>
    document.querySelector<HTMLInputElement>('form[data-v2-item-type="secret_request"] input');
  await vi.waitFor(() => expect(field()).not.toBeNull());
  await vi.waitFor(() => expect(pillCount()).toBe("1/2"));
  // The chat keeps a line for each, and only the pill has the controls.
  expect(document.querySelectorAll("[data-pill-request-line]")).toHaveLength(2);
  expect(document.querySelectorAll("[data-request-id]")).toHaveLength(1);
  await userEvent.click(page.elementLocator(field()!));
  await insertText("half-typed");

  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect.element(page.getByRole("button", { name: "Allow once" })).toBeVisible();
  expect(field()).toBeNull();
  // Enter in the message box sends there and never answers the approval.
  await userEvent.click(itemEditor());
  await userEvent.keyboard("{Enter}");
  expect(runtimeResponses()).toEqual([]);

  // The chat's line brings its request back.
  await page.getByRole("button", { name: /^Asking for a secret · Deploy token/ }).click();
  await vi.waitFor(() => expect(field()?.value).toBe("half-typed"));
  await page.getByRole("button", { name: /^Asking for a secret/, expanded: true }).click();
  await vi.waitFor(() => expect(field()).toBeNull());
  await openThread(env.router, other);
  await vi.waitFor(() => expect(statusPill()).toBeNull());
  await openThread(env.router, both);
  // Folded as it was left.
  await page.getByRole("button", { name: /^Asking for a secret/, expanded: false }).click();
  await vi.waitFor(() => expect(field()?.value).toBe("half-typed"));
});

const LAPTOP = EnvironmentId.make("laptop");

function threadAskingToMove(name: string): FakeThread {
  const secret = threadAskingForSecret(name, "", { title: "Finish on the laptop" });
  return {
    ...secret,
    items: secret.items.map((item) => {
      if (item.type !== "secret_request") return item;
      const { label: _, reason: __, secretStatus: ___, ...rest } = item;
      return {
        ...rest,
        type: "handoff_request",
        environmentId: LAPTOP,
        label: "Laptop",
        handoffStatus: "pending",
      };
    }),
  };
}

const NO_SPACE = "Laptop is out of disk space.";

/** Moves to the laptop that wait until `refuse`, then fail. */
function refusedMoves() {
  const stack = new DisposableStack();
  const { promise: refused, resolve: refuse } = Promise.withResolvers<void>();
  const start = vi.fn(() =>
    Effect.promise(() => refused).pipe(
      Effect.andThen(Effect.fail(new ThreadHandoffError({ reason: "failed", message: NO_SPACE }))),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.threadHandoffOptions, () =>
      Effect.succeed({
        options: [{ environmentId: LAPTOP, label: "Laptop", projectId: null, reason: null }],
      }),
    ),
  );
  stack.use(answerRpc(WS_METHODS.threadHandoffStart, start));
  return { start, refuse, [Symbol.dispose]: () => stack.dispose() };
}

it("opens a folded request to move the thread again when the move fails", async () => {
  const asked = threadAskingToMove("pill-move");
  using moves = refusedMoves();
  await using env = await mountInbox({ threads: [asked], spacesOff: true, peerLinks: true });
  await openThread(env.router, asked);
  const move = page.getByRole("button", { name: "Move", exact: true });
  await expect.element(move).toBeEnabled();
  await move.click();
  await vi.waitFor(() => expect(moves.start).toHaveBeenCalledTimes(1));
  const toggle = (expanded: boolean) =>
    page.getByRole("button", { name: /^Asking to move this thread/, expanded });
  await toggle(true).click();
  // Opened while the move is under way, it can't be sent twice.
  await toggle(false).click();
  await expect.element(move).toBeDisabled();
  await toggle(true).click();
  await expect.element(toggle(false)).toBeVisible();

  moves.refuse();
  await expect.element(page.getByText(NO_SPACE)).toBeVisible();
  await expect.element(move).toBeEnabled();
  expect(moves.start).toHaveBeenCalledTimes(1);
});

it("leaves the request the user stepped to in front when a move behind it fails", async () => {
  const asked = threadAskingToMove("pill-move-behind");
  const approving = threadWithApprovalCard("pill-move-behind");
  const both: FakeThread = {
    ...asked,
    items: [
      ...asked.items,
      { ...approving.items.at(-1)!, ordinal: 3, startedAt: LATER_AT, updatedAt: LATER_AT },
    ],
    runtimeRequests: [{ ...approving.runtimeRequests![0]!, createdAt: LATER_AT }],
  };
  using moves = refusedMoves();
  await using env = await mountInbox({ threads: [both], spacesOff: true, peerLinks: true });
  await openThread(env.router, both);
  const move = page.getByRole("button", { name: "Move", exact: true });
  await expect.element(move).toBeEnabled();
  await move.click();
  await vi.waitFor(() => expect(moves.start).toHaveBeenCalledTimes(1));
  const next = page.getByRole("button", { name: "Next", exact: true });
  await next.click();
  await expect.element(page.getByRole("button", { name: "Allow once" })).toBeVisible();

  moves.refuse();
  await vi.waitFor(() =>
    expect(statusPill()?.querySelector("[data-pill-error-waits]")).not.toBeNull(),
  );
  await expect.element(page.getByRole("button", { name: "Allow once" })).toBeVisible();
  await next.click();
  await expect.element(page.getByText(NO_SPACE)).toBeVisible();
});

it("leaves what's typed after a clicked approval to the message box, not to the pill's next state", async () => {
  const asked = threadWithApprovalCard("pill-approve");
  await using env = await mountInbox({ threads: [asked], spacesOff: true });
  await openThread(env.router, asked);
  await page.getByRole("button", { name: "Allow once" }).click();
  await vi.waitFor(() => expect(runtimeResponses()).toHaveLength(1));
  updateFakeThread(
    {
      ...asked,
      working: "running",
      runs: [{ ...asked.runs[0]!, status: "running", completedAt: null }],
      items: asked.items.map((item) =>
        item.type === "approval_request"
          ? { ...item, status: "completed", completedAt: LATER_AT }
          : item,
      ),
      runtimeRequests: [
        { ...asked.runtimeRequests![0]!, status: "resolved", resolvedAt: LATER_AT },
      ],
      pendingRuntimeRequest: null,
    },
    { detail: true },
  );
  await vi.waitFor(() => expect(statusPill()?.textContent).toMatch(/^Starting/));
  await userEvent.keyboard("next");
  await expect.element(itemEditor()).toMatchTextContent("next");
});

it("pastes each key into its own secret: the one the pill shows, then the one still empty", async () => {
  const asked = threadAskingForSecret("pill-keys", "Deploy token");
  const run = { ...asked.runs[0]!, status: "waiting" as const, completedAt: null };
  const first = { ...asked.items.at(-1)!, runId: run.id };
  const thread = {
    ...asked,
    runs: [run],
    working: "waiting",
    items: [
      ...asked.items.slice(0, -1),
      first,
      {
        ...first,
        id: TurnItemId.make("pill-keys-second"),
        ordinal: 3,
        label: "Registry token",
        startedAt: LATER_AT,
        updatedAt: LATER_AT,
      } as OrchestrationV2TurnItem,
    ],
    runtimeRequests: [],
  } satisfies FakeThread;
  await using env = await mountInbox({ threads: [thread], spacesOff: true });
  await openThread(env.router, thread);
  const field = () =>
    document.querySelector<HTMLInputElement>('form[data-v2-item-type="secret_request"] input');
  const shownSecret = () => field()?.closest("form")?.getAttribute("data-request-id");
  await vi.waitFor(() => expect(pillCount()).toBe("1/2"));
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await vi.waitFor(() => expect(shownSecret()).toBe("pill-keys-second"));
  const paste = (key: string) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", key);
    itemEditor()
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
  };
  const registryKey = `npm_${"aBC1".repeat(9)}`;
  const deployKey = `npm_${"zYX2".repeat(9)}`;
  await userEvent.click(itemEditor());
  paste(registryKey);
  await vi.waitFor(() => expect(field()?.value).toBe(registryKey));
  expect(shownSecret()).toBe("pill-keys-second");
  paste(deployKey);
  await vi.waitFor(() => expect(shownSecret()).toBe("pill-keys-secret"));
  expect(field()?.value).toBe(deployKey);
  await expect.element(itemEditor()).not.toMatchTextContent("npm_");
});

it("over an ask, keeps the secret being typed when a question comes, and sends to the ask while it shows", async () => {
  const secret = threadAskingForSecret("asking", "Deploy token");
  await using env = await mountInbox({
    view: "inbox",
    threads: [secret],
    board: {
      ...BOARD,
      desks: [{ ...BOARD.desks[0]!, thread: `t3-thread://v2/${ENVIRONMENT_ID}/${secret.id}` }],
    },
  });
  await mainRow(/Send the launch note\?/).click();
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  const folded = page.getByRole("button", { name: "Asking for a secret", expanded: false });
  await expect.element(folded).toBeVisible();
  // By keyboard the pill that takes the button's place takes its focus.
  folded.element().focus();
  await userEvent.keyboard("{Enter}");
  const field = () =>
    document.querySelector<HTMLInputElement>('form[data-v2-item-type="secret_request"] input');
  await vi.waitFor(() => expect(field()).not.toBeNull());
  expect(document.activeElement).toBe(statusPill()?.querySelector("[data-pill-toggle]"));
  await userEvent.click(page.elementLocator(field()!));
  await userEvent.keyboard("12");

  const question = ASKING_THREAD.items.find((item) => item.type === "user_input_request")!;
  updateFakeThread(
    {
      ...secret,
      items: [...secret.items, { ...question, ordinal: 3 }],
      runtimeRequests: ASKING_THREAD.runtimeRequests!,
    },
    { detail: true },
  );
  await vi.waitFor(() => expect(pillCount()).toMatch(/^\d\/2$/));
  await userEvent.keyboard("1");
  expect(field()?.value).toBe("121");
  await userEvent.click(itemEditor());
  await insertText("Do not publish");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));
  expect(runtimeResponses()).toEqual([]);
});
