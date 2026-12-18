import { createMemoryHistory } from "@tanstack/react-router";
import {
  ProjectId,
  WS_METHODS,
  type OrchestrationV2Command,
  type ProjectReadFileInput,
  type ProjectWriteFileInput,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// Routes load lazily; their first transform would eat the test's timeout.
import "~/components/ChatView";
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { __resetBoardDataForTests } from "./boardData";
import { DEFAULT_FORK_SETTINGS, updateForkSettings } from "./forkSettings";
import { DEFAULT_INBOX_SHORTCUTS, type InboxShortcuts } from "./inboxShortcuts.logic";
import { useInboxUiStore } from "./inboxView";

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

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the Board suites' harness: request latency tracking needs a real socket
vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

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
      domains: [{ slug: "ops", label: "Ops", color: "#22a37a" }],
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
        },
      ],
      rows: [],
      today: [],
      errors: [],
    },
  ],
};

/** The fake environment declares one Board folder and serves `board`. */
let boardFolders = 0;
function declareBoard(board: () => unknown) {
  const folder = `/inbox-board-${(boardFolders += 1)}`;
  const read = answerRpc(WS_METHODS.projectsReadFile, (input: ProjectReadFileInput) => {
    const contents =
      input.relativePath === "~/.t3/board.json"
        ? JSON.stringify({ boards: [{ folder }] })
        : input.cwd === folder && input.relativePath === "data.json"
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
  } = {},
) {
  const stack = new AsyncDisposableStack();
  stack.use(
    installFakeEnvironment([DESK_THREAD, OTHER_THREAD, REPLY_THREAD], {
      acceptCommands: true,
      extraProjects: [{ id: OTHER_PROJECT, title: "Other" }],
      ...(options.holdCommand ? { holdCommand: options.holdCommand } : {}),
    }),
  );
  stack.use(declareBoard(() => BOARD));
  stack.use(acceptAttachmentUploads());
  __resetBoardDataForTests();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  localStorage.removeItem("t3code:fork:board-sent-answers");
  localStorage.removeItem("t3code:fork:board-answer-routes");
  localStorage.setItem(
    "t3code:fork:sidebar-view",
    JSON.stringify(options.view === "inbox" ? { studio: "inbox" } : {}),
  );
  stack.defer(() => {
    localStorage.removeItem("t3code:fork:sidebar-view");
    localStorage.removeItem("t3code:fork:board-sent-answers");
    localStorage.removeItem("t3code:fork:board-answer-routes");
  });
  useInboxUiStore.setState({ expandedKey: null, laterOpen: false });
  updateForkSettings({
    boardEnabled: true,
    spacesEnabled: true,
    spaces: SPACES,
    defaultSpaceId: "studio",
    activeSpaceId: "studio",
    inboxShortcuts: { ...DEFAULT_INBOX_SHORTCUTS, ...options.inboxShortcuts },
  });
  stack.defer(() => {
    updateForkSettings({ ...DEFAULT_FORK_SETTINGS, spacesEnabled: false });
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`] }),
  );
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  return { router, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

const inboxList = () => page.getByRole("group", { name: "Inbox", exact: true });
const section = (name: string) => page.getByRole("region", { name, exact: true });
const rowTexts = (name: string) =>
  [
    ...(section(name)
      .query()
      ?.querySelectorAll("[data-inbox-row] > span:first-child > span:first-child") ?? []),
  ].map((node) => node.textContent);
const messageDispatches = () =>
  dispatchedCommands().filter((command) => command.type === "message.dispatch");
const insertText = (text: string) => cdp().send("Input.insertText", { text });
const switchViewKey = "{ControlOrMeta>}{Shift>}\\{/Shift}{/ControlOrMeta}";

it("switches each Space between Inbox and Threads and keeps the choice per Space", async () => {
  await using env = await mountInbox();
  const { router } = env;
  const sidebarView = page.getByRole("group", { name: "Sidebar view" });
  await expect.element(sidebarView).toBeVisible();
  // Threads until switched: today's sidebar.
  await expect.element(page.getByText(`Thread ${DESK_THREAD.id}`).first()).toBeVisible();
  expect(inboxList().query()).toBeNull();

  await page.getByRole("button", { name: /^Inbox, 2 need you/ }).click();
  await expect.element(inboxList()).toBeVisible();
  await vi.waitFor(() =>
    expect(rowTexts("Needs you")).toEqual([
      "How much budget should each request hold?",
      "Send the launch note?",
    ]),
  );

  // Another Space starts on Threads and has nothing of Studio's in its Inbox.
  await act(() => updateForkSettings({ activeSpaceId: "elsewhere" }));
  await vi.waitFor(() => expect(inboxList().query()).toBeNull());
  await userEvent.keyboard(switchViewKey);
  await expect.element(inboxList()).toBeVisible();
  await expect.element(page.getByText("Nothing needs you here.")).toBeVisible();
  await userEvent.keyboard(switchViewKey);
  await vi.waitFor(() => expect(inboxList().query()).toBeNull());

  // Back in Studio, its Inbox is still chosen, and the choice outlives a reload.
  await act(() => updateForkSettings({ activeSpaceId: "studio" }));
  await expect.element(inboxList()).toBeVisible();
  expect(JSON.parse(localStorage.getItem("t3code:fork:sidebar-view") ?? "{}")).toEqual({
    studio: "inbox",
    elsewhere: "threads",
  });
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${OTHER_THREAD.id}`);
});

it("lists Needs you, Replies, In flight and a folded Later from the Space's Board", async () => {
  await using _env = await mountInbox({ view: "inbox" });
  await vi.waitFor(() =>
    expect(rowTexts("Needs you")).toEqual([
      "How much budget should each request hold?",
      "Send the launch note?",
    ]),
  );
  await expect.element(section("Needs you").getByText("Ops · Decide")).toBeVisible();
  expect(rowTexts("Replies")).toEqual([`Thread ${REPLY_THREAD.id}`]);
  expect(rowTexts("In flight")).toEqual(["Deploy the fix?"]);
  // Later, a future start and a banner fold away until opened.
  const later = page.getByRole("button", { name: /^Later/ });
  await expect.element(later).toHaveAttribute("aria-expanded", "false");
  expect(page.getByText("Plan the offsite").query()).toBeNull();
  await later.click();
  for (const ask of ["Plan the offsite", "Renew the domain", "Pay the invoice"]) {
    await expect.element(page.getByText(ask)).toBeVisible();
  }
  // The key hints sit under the list.
  await expect.element(page.getByText(/Esc\s*back to list/)).toBeVisible();
});

it("answers by button into the item's thread, moves it to In flight and opens the next item", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await page.getByRole("button", { name: /How much budget should each request hold\?/ }).click();
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
  });
  const card = page.getByRole("article", { name: "Board item" });
  await expect
    .element(card.getByText("Reserve enough for the largest expected request."))
    .toBeVisible();
  await expect.element(card.getByText(/^Requests above the limit fail\./)).toBeVisible();
  // History stays folded; the recommended answer is the filled one, each with its key.
  expect(card.getByText("Raised twice last month.").query()).not.toBeVisible();
  const recommended = card.getByRole("button", { name: /^Use the maximum/ });
  await expect.element(recommended).toBeVisible();
  expect(recommended.element().getAttribute("aria-keyshortcuts")).toMatch(/\+1$/);
  expect(
    card
      .getByRole("button", { name: /^Add a safety margin/ })
      .element()
      .getAttribute("aria-keyshortcuts"),
  ).toMatch(/\+2$/);
  // The thread's model stays its own: the route chip names the thread.
  await expect.element(page.getByText(`↳ Thread ${DESK_THREAD.id}`)).toBeVisible();

  await recommended.click();
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([
      { threadId: DESK_THREAD.id, text: "Board budget: Use the maximum" },
    ]),
  );
  await vi.waitFor(() =>
    expect(rowTexts("In flight")).toContain("How much budget should each request hold?"),
  );
  expect(rowTexts("Needs you")).toEqual(["Send the launch note?"]);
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
  await page.getByRole("button", { name: /Send the launch note\?/ }).click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  const editor = page.getByRole("textbox", {
    name: `Message Thread ${DESK_THREAD.id}`,
    exact: true,
  });
  await expect.element(editor).toBeVisible();
  await expect.element(editor).not.toHaveTextContent("my own note");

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
  await vi.waitFor(() => expect(rowTexts("In flight")).toContain("Send the launch note?"));
  expect(readComposerDraftPrompt(deskRef)).toBe("my own note");
  // An answered item takes no second answer.
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
});

it("unfolds the thread's conversation above the card with ⌘G and folds it again", async () => {
  await using _env = await mountInbox({ view: "inbox" });
  await page.getByRole("button", { name: /How much budget should each request hold\?/ }).click();
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  const card = page.getByRole("article", { name: "Board item" });
  await expect.element(card).toBeVisible();
  expect(pane()).not.toBeNull();
  const toggle = card.getByRole("button", { name: /Show full conversation/ });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle.element().getAttribute("aria-keyshortcuts")).toMatch(/^(Meta|Control)\+G$/);

  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await vi.waitFor(() => expect(pane()).toBeNull());
  await expect.element(page.getByText(`Answer 0 for ${DESK_THREAD.id}.`)).toBeVisible();
  // The card is the conversation's last entry.
  const timeline = document.querySelector(".messages-timeline-scroll");
  expect(timeline?.querySelector("[data-fork-inbox-card]")).not.toBeNull();
  await expect
    .element(card.getByRole("button", { name: /Hide conversation/ }))
    .toHaveAttribute("aria-expanded", "true");
  // The sidebar stays on the Inbox with the item's row current.
  await expect
    .element(inboxList().getByRole("button", { name: /How much budget/ }))
    .toHaveAttribute("aria-current", "page");

  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await vi.waitFor(() => expect(pane()).not.toBeNull());
});

it("answers with ⌘1 from the composer, steps with ⌘⇧] and ↑/↓, and Escape returns to the list", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  // ↑/↓ move through the list and Enter opens.
  const firstRow = inboxList().getByRole("button", { name: /How much budget/ });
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

  // Escape from the composer goes back to the list, without stopping the thread.
  const editor = page.getByRole("textbox", {
    name: `Message Thread ${DESK_THREAD.id}`,
    exact: true,
  });
  await userEvent.click(editor);
  await insertText("half typed");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-current")).toBe("page"));
  expect(dispatchedCommands().map((command) => command.type)).not.toContain("run.interrupt");
  expect(messageDispatches()).toEqual([]);

  // ⌘2 picks the second answer even while typing.
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([
      { threadId: DESK_THREAD.id, text: "Board budget: Add a safety margin" },
    ]),
  );

  // ⌘⇧\ leaves the Inbox and shows the thread as a plain chat.
  await userEvent.keyboard(switchViewKey);
  await vi.waitFor(() => expect(inboxList().query()).toBeNull());
  await vi.waitFor(() => expect(router.state.location.search).not.toHaveProperty("inboxItem"));
});

const itemEditor = () => page.getByRole("textbox", { name: /^Message/ });
const sentBoardAnswers = () =>
  messageDispatches().filter((command) => "text" in command && command.text.startsWith("Board "));

it("locks an item the bot is working on: no answer buttons, no composer send, no ⌘1", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await inboxList()
    .getByRole("button", { name: /Deploy the fix\?/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/deploy" }),
  );
  const card = page.getByRole("article", { name: "Board item" });
  await expect.element(card.getByText("The bot is working on your answer.")).toBeVisible();
  expect(card.getByRole("button", { name: /^Ship/ }).query()).toBeNull();

  // The composer says why instead of sending.
  await userEvent.click(itemEditor());
  await insertText("again");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("The bot is working on your answer.").nth(1)).toBeVisible();
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  expect(messageDispatches()).toEqual([]);
});

it("opens an item whose answers start a new thread on the Board, not over a draft", async () => {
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
  await inboxList()
    .getByRole("button", { name: /Send the launch note\?/ })
    .click();
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/board"));
  await expect.element(page.getByText("The draft is ready.").first()).toBeVisible();
  expect(router.state.location.search).not.toHaveProperty("inboxItem");
  expect(document.querySelector("[data-fork-inbox-card]")).toBeNull();
});

it("drops the item view once the Inbox is left by a Space switch or Back", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  useComposerDraftStore
    .getState()
    .setPrompt({ environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id }, "");
  await inboxList()
    .getByRole("button", { name: /Send the launch note\?/ })
    .click();
  await vi.waitFor(() => expect(pane()).not.toBeNull());

  // A Space with no thread to return to keeps the route, and shows its Threads view.
  localStorage.removeItem("t3code:fork:space-last-threads");
  await page.getByRole("tab", { name: /^Elsewhere/ }).click();
  await vi.waitFor(() => expect(pane()).toBeNull());
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" });
  await userEvent.click(itemEditor());
  await insertText("hello thread");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messageDispatches()).toMatchObject([{ threadId: DESK_THREAD.id, text: "hello thread" }]),
  );
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
  expect(sentBoardAnswers()).toEqual([]);

  // Back to a route that still names the item, after ⌘⇧\ left Studio's Inbox.
  await page.getByRole("tab", { name: /^Studio/ }).click();
  await inboxList()
    .getByRole("button", { name: /Send the launch note\?/ })
    .click();
  await inboxList()
    .getByRole("button", { name: /How much budget/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await userEvent.keyboard(switchViewKey);
  await vi.waitFor(() => expect(inboxList().query()).toBeNull());
  await act(() => router.history.back());
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  expect(pane()).toBeNull();
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{ControlOrMeta>}2{/ControlOrMeta}");
  expect(sentBoardAnswers()).toEqual([]);
});

it("claims Escape in the item view even while sidebar search hides the list", async () => {
  await using _env = await mountInbox({ view: "inbox" });
  await inboxList()
    .getByRole("button", { name: /How much budget/ })
    .click();
  const card = page.getByRole("article", { name: "Board item" });
  const toggle = card.getByRole("button", { name: /Show full conversation/ });
  await expect.element(toggle).toBeVisible();
  await userEvent.click(page.getByRole("combobox", { name: "Search threads" }));
  await insertText("zzz");
  await vi.waitFor(() => expect(inboxList().query()).toBeNull());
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
  await inboxList()
    .getByRole("button", { name: /How much budget/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  await userEvent.click(itemEditor());
  await insertText("Typed answer");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messageDispatches()).toHaveLength(1));

  // The button, ⌘1, and a second Enter all wait on the first answer.
  await page
    .getByRole("article", { name: "Board item" })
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

it("adds a Board panel answer to the item composer only for the item it answers", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await inboxList()
    .getByRole("button", { name: /How much budget/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" }),
  );
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  const panel = page.getByTestId("board-right-panel-tab");
  const typed = () => itemEditor().element().textContent ?? "";
  const before = typed();
  // Another item, answered in the same desk thread beside the open one.
  await act(() =>
    useRightPanelStore.getState().openBoard(deskRef, { itemKey: "studio/copy", scope: "all" }),
  );
  await panel
    .getByRole("button", { name: /^Send it/ })
    .first()
    .click({ modifiers: ["ControlOrMeta"] });
  await expect.element(page.getByText("Open this item to answer it.")).toBeVisible();
  expect(typed()).toBe(before);

  await act(() =>
    useRightPanelStore.getState().openBoard(deskRef, { itemKey: "studio/budget", scope: "all" }),
  );
  await panel
    .getByRole("button", { name: /^Add a safety margin/ })
    .first()
    .click({ modifiers: ["ControlOrMeta"] });
  await vi.waitFor(() => expect(typed()).toMatch(/Add a safety margin$/));
  expect(typed()).not.toContain("Board ");
  expect(messageDispatches()).toEqual([]);
});

it("drops the item view in another Space's Inbox that doesn't list the item", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  await inboxList()
    .getByRole("button", { name: /Send the launch note\?/ })
    .click();
  await vi.waitFor(() => expect(pane()).not.toBeNull());

  // A Space with no thread to return to keeps the route; its sidebar switches to its Inbox.
  localStorage.removeItem("t3code:fork:space-last-threads");
  await page.getByRole("tab", { name: /^Elsewhere/ }).click();
  await userEvent.keyboard(switchViewKey);
  await expect.element(page.getByText("Nothing needs you here.")).toBeVisible();
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" });
  expect(pane()).toBeNull();
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
  expect(sentBoardAnswers()).toEqual([]);
});

it("leaves ⌘1 to the composer's stash drawer while it is open", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await inboxList()
    .getByRole("button", { name: /How much budget/ })
    .click();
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
  await inboxList()
    .getByRole("button", { name: /Send the launch note\?/ })
    .click();
  await vi.waitFor(() =>
    expect(router.state.location.search).toMatchObject({ inboxItem: "studio/copy" }),
  );
  const pane = () => document.querySelector("[data-fork-inbox-pane]");
  const card = page.getByRole("article", { name: "Board item" });
  const toggle = card.getByRole("button", { name: /Show full conversation/ });
  await expect.element(toggle).toBeVisible();
  expect(toggle.element().getAttribute("aria-keyshortcuts")).toMatch(/^Shift\+(Meta|Control)\+Y$/);
  expect(
    card.getByRole("button", { name: /^Hold/ }).element().getAttribute("aria-keyshortcuts"),
  ).toMatch(/Shift\+(Meta\+)?2$/);
  await expect.element(page.getByText(/⇧⌘1–9\s*answer|Ctrl\+Shift\+1–9\s*answer/)).toBeVisible();

  // The old keys no longer act.
  (document.activeElement as HTMLElement | null)?.blur();
  await userEvent.keyboard("{ControlOrMeta>}g{/ControlOrMeta}");
  await userEvent.keyboard("{ControlOrMeta>}1{/ControlOrMeta}");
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

it("opens a pull request link from the card in the right panel and stays on the item", async () => {
  await using env = await mountInbox({ view: "inbox" });
  const { router } = env;
  await inboxList()
    .getByRole("button", { name: /How much budget/ })
    .click();
  const card = page.getByRole("article", { name: "Board item" });
  await card.getByRole("link", { name: "the fix" }).click();
  const deskRef = { environmentId: ENVIRONMENT_ID, threadId: DESK_THREAD.id };
  await vi.waitFor(() =>
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, deskRef).surfaces,
    ).toContainEqual(expect.objectContaining({ kind: "pull-request", number: 12 })),
  );
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${DESK_THREAD.id}`);
  expect(router.state.location.search).toMatchObject({ inboxItem: "studio/budget" });
});
