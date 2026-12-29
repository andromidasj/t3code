import { createMemoryHistory } from "@tanstack/react-router";
import {
  NodeId,
  ProjectId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Command,
  OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts/orchestrationV2";
import type { ProjectReadFileInput } from "@t3tools/contracts/project";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// Routes load lazily; their first transform would eat the test's timeout.
import "~/components/ChatView";
import { useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { startWorkspaceFocusIn } from "~/lib/workspaceFocus";
import {
  holdQuestionAttachmentPreparation,
  questionAttachmentDraftId,
} from "~/questionAttachments";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  answerRpc,
  installFakeEnvironment,
  acceptPendingCommand,
  projectionOf,
  rejectPendingCommand,
  threadWithHistory,
  updateFakeThread,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import {
  __isBoardReadingForTests,
  __resetBoardDataForTests,
  readLatestBoardSnapshot,
} from "./boardData";
import { __resetFocusOutboxForTests, releaseHeldAnswer, useFocusOutbox } from "./focusOutbox";
import { useFocusStore } from "./focusView";
import { DEFAULT_FORK_SETTINGS, updateForkSettings, type InboxLayout } from "./forkSettings";
import { REPLY_DRAFT_KEY } from "./inboxReply";
import { useInboxUiStore } from "./inboxUiStore";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the Board suites' harness: a fake driver for the environment's socket
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const DESK_THREAD = threadWithHistory("desk", 1);
const OTHER_THREAD = threadWithHistory("other", 1);
const DESK_LINK = `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`;
const AT = "2026-03-17T19:13:00.000Z";

interface TestItem {
  readonly id: string;
  ask: string;
  type: string;
  when: string;
  summary?: string;
  details?: string;
  options?: string[];
  labels?: string[];
  status?: string;
  thread?: string;
}

const ITEMS: ReadonlyArray<TestItem> = [
  {
    id: "cover",
    type: "decide",
    ask: "Which cover should the reader survey use?",
    when: "now",
    summary: "Both are ready. I'd use the harbor photo.",
    details:
      "Readers picked it twice.\n\n## Numbers\n\n| Cover | Votes |\n| --- | --- |\n| Harbor | 41 |",
    options: ["Harbor photo*", "Plain blue"],
  },
  {
    id: "note",
    type: "send",
    ask: "Send the launch note?",
    when: "now",
    summary: "The draft is ready.",
    options: ["Send it*", "Hold"],
  },
  {
    id: "sign",
    type: "decide",
    ask: "What should the holiday hours say?",
    when: "now",
    summary: "The sign goes up Friday.",
  },
  {
    id: "font",
    type: "decide",
    ask: "Pick a font for the menu",
    when: "anytime",
    summary: "Either prints well.",
    options: ["Serif*", "Sans"],
  },
  {
    id: "shelves",
    type: "do",
    ask: "Measure the back shelves",
    when: "anytime",
    summary: "For the new trays.",
  },
];

const boardOf = (items: ReadonlyArray<TestItem>, thread: string | null = DESK_LINK) => ({
  built: "2026-12-01T10:00:00-06:00",
  desks: [
    {
      name: "Bakery",
      // Without a thread its answers start one, in the project it is named after.
      slug: thread === null ? "render" : "bakery",
      ...(thread === null ? {} : { thread }),
      items: structuredClone(items) as TestItem[],
      rows: [],
      today: [],
      errors: [],
    },
  ],
});
type TestBoard = ReturnType<typeof boardOf>;

let folders = 0;
function serveBoard(board: () => TestBoard | null) {
  const folder = `/focus-board-${(folders += 1)}`;
  return answerRpc(WS_METHODS.projectsReadFile, (input: ProjectReadFileInput) => {
    const contents =
      input.relativePath === "~/.t3/board.json"
        ? JSON.stringify({ boards: [{ folder }] })
        : input.cwd === folder && input.relativePath === "data.json" && board() !== null
          ? JSON.stringify(board())
          : null;
    return Effect.succeed({
      relativePath: input.relativePath,
      contents: contents ?? "",
      byteLength: contents?.length ?? 0,
      truncated: false,
      exists: contents !== null,
    });
  });
}

/** Accepts attachment uploads; `held` keeps their bytes going until the test ends them. */
function acceptUploads(held: XMLHttpRequest[] | null): Disposable {
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    if (held === null) queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
    else held.push(this);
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

const space = (id: string, name: string, project: string) => ({
  id,
  name,
  icon: "folder" as const,
  tint: "sky" as const,
  projectKeys: [`${ENVIRONMENT_ID}:/workspace/${project}`],
  gridThreadKeys: [],
  gridLabels: {},
});

async function mountFocus(
  options: {
    readonly board?: TestBoard | (() => TestBoard | null);
    readonly threads?: ReadonlyArray<FakeThread>;
    readonly holdCommand?: (command: OrchestrationV2Command) => boolean;
    readonly path?: string;
    readonly layout?: InboxLayout;
    readonly uploads?: XMLHttpRequest[];
    readonly size?: readonly [number, number];
  } = {},
) {
  const stack = new AsyncDisposableStack();
  stack.use(
    installFakeEnvironment([DESK_THREAD, OTHER_THREAD, ...(options.threads ?? [])], {
      acceptCommands: true,
      extraProjects: [{ id: ProjectId.make("project-other"), title: "Other" }],
      ...(options.holdCommand ? { holdCommand: options.holdCommand } : {}),
    }),
  );
  const { board = boardOf(ITEMS) } = options;
  stack.use(serveBoard(typeof board === "function" ? board : () => board));
  stack.use(acceptUploads(options.uploads ?? null));
  __resetBoardDataForTests();
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: AT });
  for (const key of [
    "board-sent-answers",
    "board-answer-routes",
    "inbox-moves",
    "inbox-runs-seen:v2",
    "inbox-filter",
    "inbox-opened",
    "sidebar-view",
    "sidebar-view-routes",
  ]) {
    localStorage.removeItem(`t3code:fork:${key}`);
  }
  localStorage.setItem("t3code:fork:r1:needs-view", JSON.stringify("focus"));
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  __resetFocusOutboxForTests();
  useFocusStore.setState(useFocusStore.getInitialState(), true);
  useInboxUiStore.setState(useInboxUiStore.getInitialState(), true);
  updateForkSettings({
    inboxLayout: options.layout ?? "split",
    boardEnabled: true,
    spacesEnabled: true,
    spaces: [space("shop", "Shop", "render"), space("elsewhere", "Elsewhere", "Other")],
    defaultSpaceId: "shop",
    activeSpaceId: "shop",
  });
  stack.defer(() => {
    for (const { id } of ITEMS) localStorage.removeItem(`${REPLY_DRAFT_KEY}bakery/${id}`);
    updateForkSettings({ ...DEFAULT_FORK_SETTINGS, spacesEnabled: false });
    useRightPanelStore.setState({ byThreadKey: {} });
  });
  await page.viewport(...(options.size ?? [1440, 900]));
  const router = getRouter(createMemoryHistory({ initialEntries: [options.path ?? "/inbox"] }));
  await router.load();
  stack.defer(() => router.history.push("/"));
  // The app starts it as it loads.
  stack.defer(startWorkspaceFocusIn(document));
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  // Not one that would go out as the page closes.
  stack.defer(__resetFocusOutboxForTests);
  stack.defer(() =>
    vi.waitFor(() => expect(__isBoardReadingForTests()).toBe(false), { timeout: 5000 }),
  );
  return { router, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

let clockAhead = 0;
/** Reads the Board again, as coming back to the window does. */
function refreshBoard() {
  clockAhead += 10_000;
  using _clock = vi.spyOn(Date, "now").mockReturnValue(new Date().getTime() + clockAhead);
  window.dispatchEvent(new Event("focus"));
}

const card = (name: string | RegExp) => page.getByRole("article", { name });
const tray = () => page.getByRole("region", { name: "Answer", exact: true });
const trayBox = () => {
  const box = document.querySelector("[data-focus-tray]")!.getBoundingClientRect();
  return [box.top, box.left, box.width, box.height].map(Math.round);
};
const progress = () => document.querySelector("[data-focus-progress]")?.textContent;
const sentTexts = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "message.dispatch" && "text" in command ? [command.text] : [],
  );
const outbox = () => useFocusOutbox.getState().entries.map(({ key, stage }) => `${key} ${stage}`);
/** Ends the moment an answer can be taken back in. */
const letGo = () => act(() => void releaseHeldAnswer());
const decisions = () =>
  dispatchedCommands().filter((command) => command.type === "runtime-request.respond");
const editor = () => page.getByRole("textbox", { name: /^Message/ });
const insertText = (text: string) => cdp().send("Input.insertText", { text });

/** What another window left on its way, under the lock it holds while it is open. */
const OTHER_WINDOW = "t3code:fork:r1:unsent:other";
const leaveUnsent = () =>
  localStorage.setItem(
    OTHER_WINDOW,
    JSON.stringify({ locked: true, until: 0, answers: { "bakery/note": "Hold" } }),
  );
const COVER = "Which cover should the reader survey use?";
const NOTE = "Send the launch note?";
const HOURS = "What should the holiday hours say?";

/** A thread waiting on the user: a command to approve (`prompt` null says nothing), or a question. */
function askingThread(
  name: string,
  request:
    | { readonly kind: "command"; readonly prompt: string | null }
    | {
        readonly kind: "question";
        readonly options: ReadonlyArray<
          string | { readonly label: string; readonly value: string }
        >;
      },
): FakeThread {
  const thread = threadWithHistory(name, 1);
  const at = DateTime.makeUnsafe(AT);
  const requestId = RuntimeRequestId.make(`${name}-request`);
  const nodeId = NodeId.make(`${name}-node`);
  const base = {
    id: TurnItemId.make(`turn-item:runtime-request:${requestId}`),
    threadId: thread.id,
    runId: null,
    nodeId,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 2,
    status: "waiting" as const,
    title: null,
    startedAt: at,
    completedAt: null,
    updatedAt: at,
    requestId,
  };
  const kind = request.kind === "command" ? ("command" as const) : ("user_input" as const);
  return {
    ...thread,
    pendingRuntimeRequest: { id: requestId, kind, createdAt: at },
    items: [
      ...thread.items,
      request.kind === "command"
        ? {
            ...base,
            type: "approval_request" as const,
            requestKind: "command" as const,
            ...(request.prompt === null ? {} : { prompt: request.prompt }),
          }
        : {
            ...base,
            type: "user_input_request" as const,
            questions: [
              {
                id: "region",
                header: "Region",
                question: "Which region first?",
                options: request.options.map((option) =>
                  typeof option === "string"
                    ? { label: option, description: `Start ${option}` }
                    : { ...option, description: `Start ${option.value}` },
                ),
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
        kind,
        status: "pending",
        responseCapability: {
          type: "live",
          providerSessionId: ProviderSessionId.make(`${name}-session`),
        },
        createdAt: at,
        resolvedAt: null,
      },
    ],
  };
}

it("opens on the first decision, and an answer brings the next with the tray where it was", async () => {
  await using env = await mountFocus();
  await expect.element(card(COVER)).toBeVisible();
  await vi.waitFor(() =>
    expect(env.router.state.location.search).toMatchObject({ inboxItem: "bakery/cover" }),
  );
  expect(progress()).toBe("1 of 3");
  await expect.element(tray().getByText(`Next: ${NOTE}`)).toBeVisible();
  await expect.element(tray()).toMatchTextContent(`To Thread ${DESK_THREAD.id}`);
  const box = trayBox();

  await userEvent.keyboard("1");
  await expect.element(card(NOTE)).toBeVisible();
  expect(progress()).toBe("2 of 3");
  expect(trayBox()).toEqual(box);
  await expect.element(tray().getByText("Answered “Harbor photo”")).toBeVisible();
  expect(sentTexts()).toEqual([]);

  // No options, one button for the reply: still the same tray.
  await userEvent.keyboard("2");
  await expect.element(card(HOURS)).toBeVisible();
  expect(trayBox()).toEqual(box);
  // The second answer sends the first; its own moment is still on.
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board cover: Harbor photo"]));
  await expect.element(tray().getByRole("button", { name: /^Undo/ })).toBeVisible();
  await letGo();
  await vi.waitFor(() =>
    expect(sentTexts()).toEqual(["Board cover: Harbor photo", "Board note: Hold"]),
  );
  await expect.element(tray().getByText("Sent “Hold”")).toBeVisible();
});

it("folds the evidence at its first heading, names it and opens it with E", async () => {
  await using _env = await mountFocus();
  await expect.element(card(COVER).getByText("Readers picked it twice.")).toBeVisible();
  const evidence = card(COVER).getByRole("button", { name: /^Evidence/ });
  await expect.element(evidence).toMatchTextContent("1 table");
  expect(card(COVER).getByText("Harbor", { exact: true }).query()).toBeNull();
  await userEvent.keyboard("e");
  await expect.element(card(COVER).getByRole("cell", { name: "Harbor" })).toBeVisible();
  await expect.element(evidence).toHaveAttribute("aria-expanded", "true");
});

it("sends once for a double click and for a held key, and answers nothing on the next", async () => {
  await using _env = await mountFocus();
  await tray()
    .getByRole("button", { name: /Harbor photo/ })
    .dblClick();
  await expect.element(card(NOTE)).toBeVisible();
  await letGo();
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board cover: Harbor photo"]));

  const press = (autoRepeat: boolean) =>
    cdp().send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "1",
      code: "Digit1",
      text: "1",
      windowsVirtualKeyCode: 49,
      autoRepeat,
    });
  // Past the moment that drops a second press of the click's own.
  await vi.waitFor(async () => {
    await press(false);
    expect(card(HOURS).query()).not.toBeNull();
  });
  await press(true);
  await press(true);
  await cdp().send("Input.dispatchKeyEvent", { type: "keyUp", key: "1", code: "Digit1" });
  await expect.element(card(HOURS)).toBeVisible();
  await letGo();
  await vi.waitFor(() =>
    expect(sentTexts()).toEqual(["Board cover: Harbor photo", "Board note: Send it"]),
  );
});

it("takes the last answer back with Z, in its place and unsent", async () => {
  await using _env = await mountFocus();
  await expect.element(card(COVER)).toBeVisible();
  await userEvent.keyboard("2");
  await expect.element(card(NOTE)).toBeVisible();
  await userEvent.keyboard("z");
  await expect.element(card(COVER)).toBeVisible();
  expect(progress()).toBe("1 of 3");
  await expect.element(tray().getByRole("button", { name: /Harbor photo/ })).toBeVisible();
  await letGo();
  expect(sentTexts()).toEqual([]);
});

it("asks again when an answer doesn't go out", async () => {
  await using _env = await mountFocus({
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await expect.element(card(COVER)).toBeVisible();
  await userEvent.keyboard("1");
  await expect.element(card(NOTE)).toBeVisible();
  expect(progress()).toBe("2 of 3");
  await letGo();
  await vi.waitFor(() => expect(sentTexts()).toHaveLength(1));
  await act(() => rejectPendingCommand("The machine is full"));
  await expect.element(page.getByText("The machine is full")).toBeVisible();
  // Still on the next one: it waits in its own place, and is offered again.
  await expect.element(card(NOTE)).toBeVisible();
  await page.getByRole("button", { name: /up next/ }).click();
  await expect.element(page.getByRole("menuitem", { name: COVER })).toBeVisible();
});

it("brings an answer that hadn't gone out when the app closed back as a draft", async () => {
  leaveUnsent();
  await using _env = await mountFocus();
  await expect.element(page.getByText("Your last answer wasn't sent")).toBeVisible();
  expect(localStorage.getItem(OTHER_WINDOW)).toBeNull();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect.element(card(NOTE)).toBeVisible();
  await tray()
    .getByRole("button", { name: /^Draft/ })
    .click();
  await expect.element(editor()).toMatchTextContent("Hold");
  expect(sentTexts()).toEqual([]);
});

it("keeps what was typed for an ask over an answer left unsent, and names that", async () => {
  leaveUnsent();
  localStorage.setItem(`${REPLY_DRAFT_KEY}bakery/note`, JSON.stringify("Wait for Ana"));
  await using _env = await mountFocus();
  await expect.element(page.getByText(/closed before “Hold” went out/)).toBeVisible();
  expect(localStorage.getItem(`${REPLY_DRAFT_KEY}bakery/note`)).toContain("Wait for Ana");
});

it("leaves an answer to the window it was given in until that window closes", async () => {
  const open = Promise.withResolvers<void>();
  const opened = Promise.withResolvers<void>();
  void navigator.locks.request(OTHER_WINDOW, () => {
    opened.resolve();
    return open.promise;
  });
  await opened.promise;
  leaveUnsent();
  await using _env = await mountFocus();
  await expect.element(card(COVER)).toBeVisible();
  await vi.waitFor(async () =>
    expect((await navigator.locks.query()).pending?.map(({ name }) => name)).toContain(
      OTHER_WINDOW,
    ),
  );
  expect(page.getByText("Your last answer wasn't sent").query()).toBeNull();
  expect(localStorage.getItem(OTHER_WINDOW)).toContain("Hold");
  open.resolve();
  await expect.element(page.getByText("Your last answer wasn't sent")).toBeVisible();
  expect(localStorage.getItem(OTHER_WINDOW)).toBeNull();
});

it("keeps Undo in reach while a reply is written", async () => {
  await using _env = await mountFocus();
  await expect.element(card(COVER)).toBeVisible();
  await userEvent.keyboard("1");
  await expect.element(card(NOTE)).toBeVisible();
  await userEvent.keyboard("r");
  await expect.element(editor()).toBeVisible();
  await page.getByRole("button", { name: /^Undo “Harbor photo”/ }).click();
  await expect.element(card(COVER)).toBeVisible();
  await letGo();
  expect(sentTexts()).toEqual([]);
});

it("holds an answer picked in the whole conversation too", async () => {
  await using _env = await mountFocus();
  await expect.element(card(COVER)).toBeVisible();
  await page.getByRole("button", { name: "Show full conversation" }).click();
  await page.getByRole("button", { name: /^Plain blue/ }).click();
  await expect.element(card(NOTE)).toBeVisible();
  await expect.element(tray().getByText("Answered “Plain blue”")).toBeVisible();
  expect(sentTexts()).toEqual([]);
});

it("sends nothing while the Board can't be read, and says so", async () => {
  const board = boardOf(ITEMS);
  let readable = true;
  await using _env = await mountFocus({ board: () => (readable ? board : null) });
  await expect.element(card(COVER)).toBeVisible();
  readable = false;
  refreshBoard();
  await vi.waitFor(() => expect(readLatestBoardSnapshot().failed).toHaveLength(1));
  await tray()
    .getByRole("button", { name: /Harbor photo/ })
    .click();
  await expect
    .element(tray().getByRole("alert"))
    .toMatchTextContent("The Board can't be read now, so nothing was sent.");
  await expect.element(card(COVER)).toBeVisible();
  await vi.waitFor(() => expect(__isBoardReadingForTests()).toBe(false));
  readable = true;
  // The press itself asks for the Board again, so the next one goes.
  await tray()
    .getByRole("button", { name: /Harbor photo/ })
    .click();
  await vi.waitFor(() => expect(readLatestBoardSnapshot().failed).toHaveLength(0));
  await tray()
    .getByRole("button", { name: /Harbor photo/ })
    .click();
  await expect.element(card(NOTE)).toBeVisible();
});

/** Starts the new threads answers ask for, once `held` resolves; the first message of each. */
function acceptLaunches(held: Promise<void> = Promise.resolve()) {
  const texts: string[] = [];
  const answered = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      texts.push(input.initialMessage?.text ?? "");
      const threadId = input.threadId ?? ThreadId.make("launched");
      const projection = projectionOf({ id: threadId, title: input.title, runs: [], items: [] });
      return Effect.promise(() => held).pipe(Effect.as({ threadId, projection, resumed: false }));
    },
  );
  return { texts, [Symbol.dispose]: () => answered[Symbol.dispose]() };
}

const goneThread = (id: string) => `t3-thread://v2/${ENVIRONMENT_ID}/${id}`;
const coverIn = (thread: string) =>
  ITEMS.map((item) => (item.id === "cover" ? { ...item, thread } : item));

it("answers in a new thread in the desk once the ask's own thread is gone, and says so", async () => {
  using _titles = answerRpc(ORCHESTRATION_V2_WS_METHODS.getThreadTitles, () => Effect.succeed({}));
  using launches = acceptLaunches();
  await using _env = await mountFocus({
    board: boardOf(coverIn(goneThread("thread-long-gone")), null),
  });
  await expect.element(card(COVER)).toBeVisible();
  await expect.element(tray()).toMatchTextContent("New thread in Bakery");
  await expect.element(tray().getByRole("button", { name: /^Change/ })).toBeVisible();
  await expect.element(tray().getByRole("button", { name: /^Later/ })).toBeVisible();
  await userEvent.keyboard("1");
  await expect.element(card(NOTE)).toBeVisible();
  await letGo();
  await vi.waitFor(() => expect(launches.texts).toEqual(["Board cover: Harbor photo"]));
  await expect.element(tray().getByText("Sent “Harbor photo”")).toBeVisible();
});

it("asks where an answer goes when its thread is gone and its desk has no project", async () => {
  using _titles = answerRpc(ORCHESTRATION_V2_WS_METHODS.getThreadTitles, () => Effect.succeed({}));
  const board = boardOf(coverIn(goneThread("thread-long-gone")), null);
  board.desks[0]!.name = "Orchard";
  board.desks[0]!.slug = "orchard";
  await using _env = await mountFocus({ board, path: "/inbox?inboxItem=orchard%2Fcover" });
  await expect.element(card(COVER)).toBeVisible();
  await expect.element(tray().getByText(/The thread this answer was for is gone/)).toBeVisible();
  expect(
    tray()
      .getByRole("button", { name: /Harbor photo/ })
      .query(),
  ).toBeNull();
  await expect.element(tray().getByRole("button", { name: /^Change/ })).toBeVisible();
});

it("sends an answer, a typed reply and a move one at a time, in the order given", async () => {
  await using _env = await mountFocus({
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await expect.element(card(COVER)).toBeVisible();
  await userEvent.keyboard("1");
  await expect.element(card(NOTE)).toBeVisible();
  await userEvent.keyboard("r");
  await expect.element(editor()).toBeVisible();
  await vi.waitFor(() => expect(editor().element().contains(document.activeElement)).toBe(true));
  await insertText("Wait a day");
  await userEvent.keyboard("{Enter}");
  // Sending the reply let the answer before it go, and waits for it.
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board cover: Harbor photo"]));
  expect(outbox()).toEqual(["bakery/cover sending", "bakery/note queued"]);
  await act(() => acceptPendingCommand());
  await vi.waitFor(() => expect(sentTexts()[1]).toBe("Board note: Wait a day"));

  // A move made meanwhile waits for the reply.
  await page.getByRole("button", { name: /up next/ }).click();
  await page.getByRole("menuitem", { name: HOURS }).click();
  await tray()
    .getByRole("button", { name: /^Later/ })
    .click();
  await page.getByRole("menuitem", { name: /^Tomorrow/ }).click();
  await vi.waitFor(() => expect(outbox()).toEqual(["bakery/note sending", "bakery/sign queued"]));
  expect(sentTexts()).toHaveLength(2);
  await act(() => acceptPendingCommand());
  await vi.waitFor(() => expect(sentTexts()[2]).toMatch(/^Board sign: Snooze until/));
  await act(() => acceptPendingCommand());
  await vi.waitFor(() => expect(outbox()).toEqual([]));
});

it("keeps a reply on its way as it was sent when its card is opened again", async () => {
  const launched = Promise.withResolvers<void>();
  using launches = acceptLaunches(launched.promise);
  await using _env = await mountFocus({ board: boardOf(ITEMS, null) });
  await expect.element(tray()).toMatchTextContent("New thread in Bakery");
  await userEvent.keyboard("r");
  const field = page.getByRole("textbox", { name: /answer|reply/i });
  await vi.waitFor(() => expect(document.activeElement).toBe(field.element()));
  await insertText("Harbor please");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches.texts).toEqual(["Board cover: Harbor please"]));
  await page.getByRole("button", { name: /up next/ }).click();
  await page.getByRole("menuitem", { name: NOTE }).click();
  await expect.element(card(NOTE)).toBeVisible();
  await page.getByRole("button", { name: /up next/ }).click();
  await page.getByRole("menuitem", { name: COVER }).click();
  await expect.element(tray().getByText("Sending…")).toBeVisible();
  await tray()
    .getByRole("button", { name: /^(Draft|Reply)/ })
    .click();
  await expect.element(field).toHaveAttribute("readonly");
  await userEvent.keyboard("{Enter}");
  launched.resolve();
  await vi.waitFor(() => expect(outbox()).toEqual([]));
  expect(launches.texts).toHaveLength(1);
});

it("writes a reply in the ask's own chat with R, and Escape brings the answers back with the draft kept", async () => {
  await using _env = await mountFocus();
  await expect.element(card(COVER)).toBeVisible();
  await userEvent.keyboard("r");
  await expect.element(editor()).toBeVisible();
  await vi.waitFor(() => expect(editor().element().contains(document.activeElement)).toBe(true));
  await expect.element(card(COVER)).toBeVisible();
  // The card reads as it did over the answers, which the composer stands in for.
  expect(
    card(COVER)
      .getByRole("button", { name: /Harbor photo/ })
      .query(),
  ).toBeNull();
  await insertText("Harbor, but crop the boat");
  await userEvent.keyboard("{Escape}");
  await expect.element(tray().getByRole("button", { name: /^Draft/ })).toBeVisible();
  expect(editor().query()).toBeNull();

  await userEvent.keyboard("r");
  await expect.element(editor()).toMatchTextContent("Harbor, but crop the boat");
  await vi.waitFor(() => expect(editor().element().contains(document.activeElement)).toBe(true));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board cover: Harbor, but crop the boat"]));
  // The next decision opens on its answers, not in a reply.
  await expect.element(card(NOTE)).toBeVisible();
  await expect.element(tray()).toBeVisible();
});

it("starts a new thread's reply in the tray's place where the ask has no thread", async () => {
  await using _env = await mountFocus({ board: boardOf(ITEMS, null) });
  await expect.element(tray()).toMatchTextContent("New thread in Bakery");
  await userEvent.keyboard("r");
  const field = page.getByRole("textbox", { name: /answer|reply/i });
  await vi.waitFor(() => expect(document.activeElement).toBe(field.element()));
  await insertText("Harbor please");
  await userEvent.keyboard("{Escape}");
  await expect.element(tray().getByRole("button", { name: /^Draft/ })).toBeVisible();
});

it("shows an approval's whole command, focuses neither answer, and goes on only once it lands", async () => {
  const command = `rsync -a ./menu/ backup:/menu/ && ${"echo done ".repeat(80)}`.trim();
  const thread = askingThread("deploy", { kind: "command", prompt: command });
  await using _env = await mountFocus({
    threads: [thread],
    holdCommand: (sent) => sent.type === "runtime-request.respond",
  });
  await expect.element(card("Run this command?")).toBeVisible();
  const text = card("Run this command?").getByText(command, { exact: true });
  await expect.element(text).toBeVisible();
  const code = text.element().closest("code")!;
  expect(code.scrollHeight).toBeLessThanOrEqual(code.clientHeight + 1);
  const approve = tray().getByRole("button", { name: "Approve", exact: true });
  await expect.element(approve).toBeVisible();
  expect(tray().element().contains(document.activeElement)).toBe(false);
  await userEvent.keyboard("1");
  expect(decisions()).toEqual([]);

  await approve.click();
  await vi.waitFor(() => expect(decisions()).toHaveLength(1));
  await expect.element(card("Run this command?")).toBeVisible();
  // Skipped and come back to, it is still on its way and can't go out twice.
  await tray().getByRole("button", { name: /^Skip/ }).click();
  await expect.element(card(COVER)).toBeVisible();
  await page.getByRole("button", { name: /up next/ }).click();
  await page.getByRole("menuitem", { name: /Needs approval/ }).click();
  await expect.element(tray().getByText("Sending…")).toBeVisible();
  await expect.element(approve).toBeDisabled();
  await act(() => rejectPendingCommand("The session is gone"));
  await expect.element(tray().getByRole("alert")).toMatchTextContent("The session is gone");
  await expect.element(card("Run this command?")).toBeVisible();
});

it("goes on after an approval lands, and never offers it again while its thread catches up", async () => {
  await using _env = await mountFocus({
    threads: [askingThread("deploy", { kind: "command", prompt: "make deploy" })],
  });
  await tray().getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(card(COVER)).toBeVisible();
  expect(decisions()).toMatchObject([{ decision: "accept" }]);
  await page.getByRole("button", { name: /up next/ }).click();
  await expect.element(page.getByRole("menuitem", { name: NOTE })).toBeVisible();
  expect(page.getByRole("menuitem", { name: /Needs approval/ }).query()).toBeNull();
});

it("answers a plain question in the tray by its digit", async () => {
  await using _env = await mountFocus({
    threads: [askingThread("region", { kind: "question", options: ["East", "West"] })],
  });
  await expect.element(card("Which region first?")).toBeVisible();
  await expect.element(card("Which region first?").getByText("Start West")).toBeVisible();
  await expect.element(tray().getByRole("button", { name: /West/ })).toBeVisible();
  await userEvent.keyboard("2");
  await expect.element(card(COVER)).toBeVisible();
  expect(decisions()).toMatchObject([{ answers: { region: "West" } }]);
});

it("answers with the option picked where two read alike", async () => {
  const thread = askingThread("region", {
    kind: "question",
    options: ["East", { label: "West", value: "west-1" }, { label: "West", value: "west-2" }],
  });
  await using _env = await mountFocus({ threads: [thread] });
  await expect.element(card("Which region first?")).toBeVisible();
  await expect.element(tray().getByRole("button", { name: /East/ })).toBeVisible();
  await userEvent.keyboard("3");
  await vi.waitFor(() => expect(decisions()).toMatchObject([{ answers: { region: "west-2" } }]));
});

it("keeps an answer started in a question's thread: its options wait for it", async () => {
  await using _env = await mountFocus({
    threads: [askingThread("region", { kind: "question", options: ["East", "West"] })],
  });
  await expect.element(tray().getByRole("button", { name: /West/ })).toBeVisible();
  await tray()
    .getByRole("button", { name: /^Reply/ })
    .click();
  const field = page.getByRole("textbox").last();
  await expect.element(field).toBeVisible();
  await field.click();
  await insertText("South, then East");
  await page.getByRole("button", { name: /Back to the answers/ }).click();
  await expect.element(tray().getByRole("button", { name: "Continue" })).toBeVisible();
  expect(tray().getByRole("button", { name: /West/ }).query()).toBeNull();
});

it.each(["types", "attaches", "is still attaching"] as const)(
  "drops an option still in line when the user %s an answer of their own",
  async (does) => {
    // A thread of its own, as a question's draft outlives its test.
    const thread = askingThread(does.replaceAll(" ", "-"), {
      kind: "question",
      options: ["East", "West"],
    });
    await using _env = await mountFocus({
      threads: [thread],
      holdCommand: (command) => command.type === "message.dispatch",
      path: "/inbox?inboxItem=bakery%2Fcover",
    });
    await expect.element(card(COVER)).toBeVisible();
    await userEvent.keyboard("1");
    await page.getByRole("button", { name: /up next/ }).click();
    await page.getByRole("menuitem", { name: /^Has a question/ }).click();
    await tray().getByRole("button", { name: /West/ }).click();
    await vi.waitFor(() =>
      expect(outbox()).toEqual(["bakery/cover sending", expect.stringMatching(/ queued$/)]),
    );
    const draftId = questionAttachmentDraftId(
      ENVIRONMENT_ID,
      thread.id,
      thread.pendingRuntimeRequest!.id,
      "region",
    );
    if (does === "types") {
      await tray()
        .getByRole("button", { name: /^Reply/ })
        .click();
      const field = page.getByRole("textbox").last();
      await field.click();
      await insertText("South, then East");
    } else if (does === "attaches") {
      const file = new File(["map"], "map.txt", { type: "text/plain" });
      useComposerDraftStore.getState().addFiles(draftId, [
        {
          type: "file",
          id: "map",
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          file,
        },
      ]);
    } else {
      const preparing = holdQuestionAttachmentPreparation(draftId);
      onTestFinished(preparing.release);
    }
    await act(() => acceptPendingCommand());
    await expect
      .element(page.getByText("Your option wasn't sent, because you started your own answer."))
      .toBeVisible();
    expect(outbox()).toEqual([]);
    expect(decisions()).toEqual([]);
    if (does === "types") {
      await page.getByRole("button", { name: /Back to the answers/ }).click();
      await expect.element(tray().getByRole("button", { name: "Continue" })).toBeVisible();
    }
  },
);

it("never offers to approve a command it can't show whole", async () => {
  await using _env = await mountFocus({
    threads: [askingThread("long", { kind: "command", prompt: `echo ${"x".repeat(120_000)}` })],
  });
  await expect.element(tray().getByText(/too long to show whole/)).toBeVisible();
  expect(tray().getByRole("button", { name: "Approve" }).query()).toBeNull();
});

it("sends a request that says nothing to its thread, with no way to approve it blind", async () => {
  await using _env = await mountFocus({
    threads: [askingThread("blank", { kind: "command", prompt: null })],
  });
  await expect.element(page.getByText(/didn't say what it wants to do/)).toBeVisible();
  expect(tray().getByRole("button", { name: "Approve" }).query()).toBeNull();
  await expect.element(tray().getByRole("button", { name: "Open thread" })).toBeVisible();
  // Skip goes on without an answer, and it stays for later.
  await userEvent.keyboard("s");
  await expect.element(card(COVER)).toBeVisible();
  expect(decisions()).toEqual([]);
  expect(progress()).toBe("2 of 4");
});

it("keeps the draft and sends nothing when the ask changes while it is written", async () => {
  const board = boardOf(ITEMS);
  await using _env = await mountFocus({ board });
  await expect.element(card(COVER)).toBeVisible();
  await userEvent.keyboard("r");
  await expect.element(editor()).toBeVisible();
  await vi.waitFor(() => expect(editor().element().contains(document.activeElement)).toBe(true));
  await insertText("Harbor");
  board.desks[0]!.items[0]!.ask = "Which cover should the spring survey use?";
  refreshBoard();
  await expect.element(card("Which cover should the spring survey use?")).toBeVisible();
  await expect.element(editor()).toMatchTextContent("Harbor");
});

it("reads the ask again before an answer when its copy is old, and stops if it changed", async () => {
  const board = boardOf(ITEMS);
  await using _env = await mountFocus({ board });
  await expect.element(card(COVER)).toBeVisible();
  board.desks[0]!.items[0]!.options = ["Harbor photo*", "Plain blue", "Neither"];
  board.desks[0]!.items[0]!.ask = "Which cover should the spring survey use?";
  clockAhead += 60_000;
  using _clock = vi.spyOn(Date, "now").mockReturnValue(new Date().getTime() + clockAhead);
  await tray()
    .getByRole("button", { name: /Harbor photo/ })
    .click();
  await expect.element(card(NOTE)).toBeVisible();
  await letGo();
  await expect
    .element(page.getByText("This ask changed. Read it again before you answer."))
    .toBeVisible();
  expect(sentTexts()).toEqual([]);
  // It waits in its own place, as it reads now.
  await page.getByRole("button", { name: /up next/ }).click();
  await expect
    .element(page.getByRole("menuitem", { name: "Which cover should the spring survey use?" }))
    .toBeVisible();
});

it("keeps a card that closes while it is open, says so, and goes on from there", async () => {
  const board = boardOf(ITEMS);
  await using _env = await mountFocus({ board });
  await expect.element(card(COVER)).toBeVisible();
  board.desks[0]!.items.splice(0, 1);
  refreshBoard();
  await expect.element(tray().getByText(/closed while you had it open/)).toBeVisible();
  await expect.element(card(COVER)).toBeVisible();
  await tray().getByRole("button", { name: "Next" }).click();
  await expect.element(card(NOTE)).toBeVisible();
});

it("holds the answers while the machine they go to is offline, and says which", async () => {
  await using _env = await mountFocus({
    board: boardOf(ITEMS, "t3-thread://v2/environment-away/thread-away"),
  });
  await expect.element(card(COVER)).toBeVisible();
  await expect.element(tray().getByText(/offline/)).toBeVisible();
  await userEvent.keyboard("1");
  await expect.element(card(COVER)).toBeVisible();
  expect(sentTexts()).toEqual([]);
});

it("keeps a draft, and an upload still going, through a Space switch and back", async () => {
  const uploads: XMLHttpRequest[] = [];
  await using _env = await mountFocus({ uploads });
  await expect.element(card(COVER)).toBeVisible();
  await userEvent.keyboard("r");
  await expect.element(editor()).toBeVisible();
  await vi.waitFor(() => expect(editor().element().contains(document.activeElement)).toBe(true));
  await insertText("Like this");
  const clipboardData = new DataTransfer();
  const png = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    ),
    (char) => char.charCodeAt(0),
  );
  clipboardData.items.add(new File([png], "crop.png", { type: "image/png" }));
  editor()
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(uploads).toHaveLength(1));

  const dot = (name: RegExp) =>
    page.getByRole("navigation", { name: "Spaces" }).getByRole("button", { name });
  await dot(/^Elsewhere/).click();
  await vi.waitFor(() => expect(card(COVER).query()).toBeNull());
  uploads[0]!.dispatchEvent(new ProgressEvent("load"));
  await dot(/^Shop/).click();
  await expect.element(card(COVER)).toBeVisible();
  if (editor().query() === null) {
    await tray()
      .getByRole("button", { name: /^Draft/ })
      .click();
  }
  await expect.element(editor()).toMatchTextContent("Like this");
  await expect.element(page.getByRole("img", { name: "crop.png" })).toBeVisible();
  expect(sentTexts()).toEqual([]);
});

it("lists what can wait with its answers inline, answered rows keeping their place", async () => {
  await using env = await mountFocus();
  await page.getByRole("button", { name: "2 can wait" }).click();
  const list = page.getByRole("region", { name: "Can wait" });
  const rows = () =>
    [...list.element().querySelectorAll<HTMLElement>("[data-inbox-row]")].map(
      (row) => row.dataset.inboxKey,
    );
  await expect.element(list.getByRole("button", { name: "Serif" })).toBeVisible();
  const order = rows();
  expect(order).toHaveLength(2);
  await list.getByRole("button", { name: "Serif" }).click();
  await expect.element(list.getByText("You answered: Serif")).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^Undo “Serif”/ })).toBeVisible();
  expect(rows()).toEqual(order);
  await letGo();
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board font: Serif"]));

  // One opened from here comes back here.
  await list
    .getByRole("button", { name: /Measure the back shelves/ })
    .first()
    .click();
  await expect.element(card("Measure the back shelves")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(list).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(card(COVER)).toBeVisible();
  expect(env.router.state.location.search).not.toHaveProperty("inboxWait");
});

it("leaves the rows of the Space it was opened in behind with a Space switch", async () => {
  await using _env = await mountFocus();
  await page.getByRole("button", { name: "2 can wait" }).click();
  await page.getByRole("button", { name: "Serif" }).click();
  await expect.element(page.getByText("You answered: Serif")).toBeVisible();
  await act(() => updateForkSettings({ activeSpaceId: "elsewhere" }));
  await expect.element(page.getByText("Nothing is waiting")).toBeVisible();
  expect(page.getByText("You answered: Serif").query()).toBeNull();
  expect(document.querySelector("[data-focus-sent]")).toBeNull();
  // Leaving let it go.
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board font: Serif"]));
});

it("ends on the replies to read, then on first light with what can wait", async () => {
  const reply = { ...threadWithHistory("reply", 1), unseenReply: true as const };
  await using _env = await mountFocus({
    board: boardOf(ITEMS.filter((item) => item.id === "note" || item.id === "font")),
    threads: [reply],
  });
  await expect.element(card(NOTE)).toBeVisible();
  await userEvent.keyboard("1");
  await expect.element(page.getByText("That's every decision for today")).toBeVisible();
  await expect.element(page.getByRole("region", { name: "Replies to read" })).toBeVisible();
  await act(() => updateFakeThread(threadWithHistory("reply", 1)));
  await expect.element(page.getByRole("heading", { name: "Inbox zero" })).toBeVisible();
  await page.getByRole("button", { name: "View" }).first().click();
  await expect.element(page.getByRole("region", { name: "Can wait" })).toBeVisible();
});

it("adds what arrives to the end, so the open decision and its place stay", async () => {
  const board = boardOf(ITEMS.slice(0, 2));
  await using _env = await mountFocus({ board });
  await expect.element(card(COVER)).toBeVisible();
  expect(progress()).toBe("1 of 2");
  board.desks[0]!.items.unshift({
    id: "oven",
    type: "decide",
    ask: "Turn the oven off?",
    when: "now",
    labels: ["urgent"],
    options: ["Yes", "No"],
  });
  refreshBoard();
  await vi.waitFor(() => expect(progress()).toBe("1 of 3"));
  await expect.element(card(COVER)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "1 urgent" })).toBeVisible();
  await page.getByRole("button", { name: "1 urgent" }).click();
  await expect.element(card("Turn the oven off?")).toBeVisible();
});
