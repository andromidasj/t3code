import { ConnectionTransientError } from "@t3tools/client-runtime/connection";
import { NodeId, RuntimeRequestId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

// Routes load lazily; their first transform would eat the test's timeout.
import "~/components/ChatView";
import "./InboxPage";
import { DraftId, queuedRunEditDraftId, useComposerDraftStore } from "~/composerDraftStore";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  acceptPendingCommand,
  answerRpc,
  dispatchedCommands,
  rejectPendingCommand,
  takeOffline,
  threadWithHistory,
  updateFakeThread,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import {
  BOARD,
  DESK_THREAD,
  OTHER_PROJECT,
  OTHER_THREAD,
  REPLY_THREAD,
  SPACES,
  mountInbox,
} from "../../test/inbox";
import { act } from "../../test/render";
import { updateForkSettings } from "./forkSettings";
import { FRONT_DESK_LANDING_KEY } from "./forkSettingsKey";
import { countSplitOpen } from "./inboxUiStore";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the Inbox suite's harness: a fake driver for the environment's socket
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

type MountOptions = NonNullable<Parameters<typeof mountInbox>[0]>;

async function mountDesk(options: MountOptions = {}) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("t3code:fork:r3:")) localStorage.removeItem(key);
  }
  localStorage.setItem(FRONT_DESK_LANDING_KEY, JSON.stringify("desk"));
  const env = await mountInbox({ view: "inbox", ...options });
  await expect.element(list()).toBeVisible();
  return env;
}

const list = () => page.getByRole("region", { name: "Front desk" });
const row = (name: RegExp) => list().getByRole("button", { name }).first();
const target = () => document.querySelector<HTMLElement>("[data-desk-target]")?.textContent ?? "";
const editor = () => page.getByTestId("composer-editor");
const typed = () =>
  document.querySelector<HTMLElement>('[data-desk-dock] [data-testid="composer-editor"]')
    ?.textContent ?? "";
const inComposer = () =>
  document.activeElement?.closest('[data-desk-dock] [data-testid="composer-editor"]') !== null &&
  document.activeElement !== document.body;
const insertText = (text: string) => cdp().send("Input.insertText", { text });
const messages = () =>
  dispatchedCommands().filter((command) => command.type === "message.dispatch");
const sentTexts = () => messages().map((command) => ("text" in command ? command.text : ""));

/** Waits until the message box writes to `name` and has the cursor, then types. */
async function typeTo(name: RegExp, text: string) {
  await vi.waitFor(() => {
    expect(target()).toMatch(name);
    expect(inComposer()).toBe(true);
  });
  await insertText(text);
  await vi.waitFor(() => expect(typed()).toContain(text));
}

function pasteImage(name: string) {
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([PNG], name, { type: "image/png" }));
  document
    .querySelector('[data-desk-dock] [data-testid="composer-editor"]')!
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
}

let clockAhead = 0;
/** Reads the Board again, as coming back to the window does once its last read has aged. */
async function refreshBoard() {
  clockAhead += 10_000;
  using _clock = vi.spyOn(Date, "now").mockReturnValue(new Date().getTime() + clockAhead);
  window.dispatchEvent(new Event("focus"));
}

const showAllNeeds = async () => {
  const more = page.getByRole("button", { name: /more: Needs you/ });
  if (more.query() !== null) await more.click();
};

const dockButtons = (name: RegExp) =>
  [...document.querySelectorAll("[data-desk-dock] button")].filter((button) =>
    name.test(button.textContent),
  );

const toNew = async () => {
  await page.getByRole("button", { name: "Back to new work" }).click();
  await vi.waitFor(() => expect(target()).toMatch(/New work in/));
};

it("keeps a draft each for new work, a reply and an answer, with its image and the cursor", async () => {
  await using _env = await mountDesk();
  await vi.waitFor(() => expect(target()).toMatch(/New work in\s*render/));
  await userEvent.click(editor());
  await typeTo(/New work in/, "Plan the winter list");
  pasteImage("plan.png");
  await expect.element(page.getByRole("img", { name: "plan.png" })).toBeVisible();

  await row(/Thread reply/).click();
  await typeTo(/Reply to\s*Thread reply/, "Good, now the tests");
  await row(/Send the launch note\?/).click();
  await typeTo(/Answer\s*Send the launch note\?/, "Only on Friday");

  await row(/Thread reply/).click();
  await typeTo(/Reply to\s*Thread reply/, ".");
  expect(typed()).toBe("Good, now the tests.");
  await toNew();
  await typeTo(/New work in/, "!");
  expect(typed()).toContain("Plan the winter list");
  await expect.element(page.getByRole("img", { name: "plan.png" })).toBeVisible();
  await row(/Send the launch note\?/).click();
  await vi.waitFor(() => expect(typed()).toBe("Only on Friday"));
  expect(messages()).toEqual([]);
});

it("runs the trial: starts work, answers an ask, continues a thread and finds the draft again", async () => {
  await using _env = await mountDesk();
  const launched: string[] = [];
  using _launch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      launched.push(input.initialMessage?.text ?? "");
      return Effect.never;
    },
  );
  await userEvent.click(editor());
  await typeTo(/New work in/, "Sort the mooring list");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launched).toEqual(["Sort the mooring list"]), { timeout: 5000 });
  await vi.waitFor(() => expect(typed()).toBe(""));
  await vi.waitFor(() => expect(target()).toMatch(/New work in/));
  await userEvent.click(editor());
  await typeTo(/New work in/, "Unfinished");
  pasteImage("sketch.png");
  await expect.element(page.getByRole("img", { name: "sketch.png" })).toBeVisible();

  await row(/Send the launch note\?/).click();
  await typeTo(/Answer/, "Send it on Friday");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toContain("Board copy: Send it on Friday"));

  await row(/Thread reply/).click();
  await typeTo(/Reply to/, "Carry on");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(messages()).toContainEqual(
      expect.objectContaining({ threadId: REPLY_THREAD.id, text: "Carry on" }),
    ),
  );
  await toNew();
  await vi.waitFor(() => expect(typed()).toContain("Unfinished"));
  await expect.element(page.getByRole("img", { name: "sketch.png" })).toBeVisible();
});

it("sends to who it named when Send was pressed, though the target changes while an image uploads", async () => {
  await using _env = await mountDesk();
  let upload: XMLHttpRequest | null = null;
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (this: XMLHttpRequest) {
    upload = this;
  });
  await row(/Thread reply/).click();
  await typeTo(/Reply to/, "See this ");
  pasteImage("shot.png");
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(upload).not.toBeNull());

  await row(/Send the launch note\?/).click();
  await typeTo(/Answer/, "Not yet sent");
  act(() => void upload!.dispatchEvent(new ProgressEvent("load")));
  await vi.waitFor(() => expect(messages()).toHaveLength(1));
  expect(messages()[0]).toMatchObject({ threadId: REPLY_THREAD.id });
  expect(typed()).toBe("Not yet sent");
});

it("keeps who it writes to as rows arrive and leave", async () => {
  const board = structuredClone(BOARD);
  await using _env = await mountDesk({ board });
  await row(/Send the launch note\?/).click();
  await typeTo(/Answer\s*Send the launch note\?/, "Wait");
  board.desks[0]!.items.unshift({
    id: "fresh",
    type: "decide",
    ask: "Pick the flag color",
    when: "now",
    options: ["Red", "Blue"],
  } as (typeof board.desks)[0]["items"][0]);
  act(() => updateFakeThread({ ...OTHER_THREAD, unseenReply: true }));
  await refreshBoard();
  await expect.element(row(/Pick the flag color/)).toBeVisible();
  expect(target()).toMatch(/Answer\s*Send the launch note\?/);
  expect(typed()).toBe("Wait");
  expect(inComposer()).toBe(true);
});

it("stops an answer whose ask changed while it was typed, and shows the new version", async () => {
  const board = structuredClone(BOARD);
  await using _env = await mountDesk({ board });
  await row(/Send the launch note\?/).click();
  await typeTo(/Answer/, "Yes, that one");
  board.desks[0]!.items[1]!.ask = "Send the launch note to every customer?";
  // The page last read the Board over a poll ago, so the send reads it again first.
  clockAhead += 60_000;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => new Date().getTime() + clockAhead);
  onTestFinished(() => clock.mockRestore());
  await userEvent.keyboard("{Enter}");
  await expect.element(row(/to every customer\?/)).toBeVisible();
  expect(typed()).toContain("Yes, that one");
  expect(messages()).toEqual([]);
});

it("keeps the text when its ask closes, and offers the ask's thread", async () => {
  const board = structuredClone(BOARD);
  await using _env = await mountDesk({ board });
  await row(/Send the launch note\?/).click();
  await typeTo(/Answer/, "Hold on");
  board.desks[0]!.items.splice(1, 1);
  await refreshBoard();
  await expect.element(page.getByText(/This ask closed while you were writing/)).toBeVisible();
  expect(typed()).toBe("Hold on");
  await page.getByRole("button", { name: "Reply to its thread" }).click();
  await vi.waitFor(() => {
    expect(target()).toMatch(/Reply to\s*Thread desk/);
    expect(typed()).toBe("Hold on");
  });
  expect(messages()).toEqual([]);
});

it("keeps the text when its thread is gone, and carries it to new work", async () => {
  const gone: FakeThread = { ...threadWithHistory("gone", 1), deleted: true };
  useComposerDraftStore
    .getState()
    .setPrompt({ environmentId: ENVIRONMENT_ID, threadId: gone.id }, "Still worth saying");
  await using env = await mountDesk({ threads: [gone], keepDevice: true });
  act(
    () =>
      void env.router.navigate({
        to: "/inbox",
        search: { deskThread: `${ENVIRONMENT_ID}:${gone.id}` },
      }),
  );
  await expect.element(page.getByText(/This thread is gone/)).toBeVisible();
  await expect.element(page.getByText("Still worth saying")).toBeVisible();
  await page.getByRole("button", { name: "Use it for new work" }).click();
  await vi.waitFor(() => {
    expect(target()).toMatch(/New work in/);
    expect(typed()).toBe("Still worth saying");
  });
  expect(messages()).toEqual([]);
});

it("keeps each Space's draft through a switch, an upload running or not", async () => {
  await using _env = await mountDesk();
  let upload: XMLHttpRequest | null = null;
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (this: XMLHttpRequest) {
    upload = this;
  });
  await row(/Thread reply/).click();
  await typeTo(/Reply to/, "From Studio ");
  pasteImage("studio.png");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(upload).not.toBeNull());
  await toNew();
  await typeTo(/New work in\s*render/, "Studio's own");

  act(() => updateForkSettings({ activeSpaceId: "elsewhere" }));
  await vi.waitFor(() => expect(target()).toMatch(/New work in\s*Other/));
  expect(typed()).toBe("");
  act(() => void upload!.dispatchEvent(new ProgressEvent("load")));
  await vi.waitFor(() => expect(messages()).toHaveLength(1));
  expect(messages()[0]).toMatchObject({ threadId: REPLY_THREAD.id });

  act(() => updateForkSettings({ activeSpaceId: "studio" }));
  await vi.waitFor(() => {
    expect(target()).toMatch(/New work in\s*render/);
    expect(typed()).toBe("Studio's own");
  });
});

it("starts new work in the project it names, each with its own draft", async () => {
  const board = structuredClone(BOARD);
  board.desks[0]!.name = "render";
  await using _env = await mountDesk({ board, oneSpace: true });
  const launched: Array<readonly [string, string]> = [];
  using _launch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      launched.push([input.projectId, input.initialMessage?.text ?? ""]);
      return Effect.never;
    },
  );
  const pickProject = async (from: RegExp, to: RegExp) => {
    await page.getByRole("button", { name: from }).click();
    await page.getByRole("menuitem", { name: to }).click();
  };
  await vi.waitFor(() => expect(target()).toMatch(/New work in\s*render/));
  // Left empty, so the app may hand its draft on to the next project.
  await pickProject(/New work starts in render/, /^Other/);
  await vi.waitFor(() => expect(target()).toMatch(/New work in\s*Other/));
  await userEvent.click(editor());
  await typeTo(/New work in\s*Other/, "Count the buoys");

  await pickProject(/New work starts in Other/, /^render/);
  await vi.waitFor(() => {
    expect(target()).toMatch(/New work in\s*render/);
    expect(typed()).toBe("");
  });
  await userEvent.click(editor());
  await typeTo(/New work in\s*render/, "Sort the list");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launched).toEqual([[PROJECT_ID, "Sort the list"]]), {
    timeout: 5000,
  });

  await pickProject(/New work starts in render/, /^Other/);
  await vi.waitFor(() => expect(typed()).toBe("Count the buoys"));
  await userEvent.click(editor());
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launched[1]).toEqual([OTHER_PROJECT, "Count the buoys"]), {
    timeout: 5000,
  });
});

it("carries a gone thread's text to its own Space's new work only", async () => {
  const gone: FakeThread = { ...threadWithHistory("gone", 1), deleted: true };
  await using env = await mountDesk({ threads: [gone], board: null, oneSpace: true });
  useComposerDraftStore
    .getState()
    .setPrompt({ environmentId: ENVIRONMENT_ID, threadId: gone.id }, "Studio only");
  act(
    () =>
      void env.router.navigate({
        to: "/inbox",
        search: { deskThread: `${ENVIRONMENT_ID}:${gone.id}` },
      }),
  );
  await page.getByRole("button", { name: "Use it for new work" }).click();
  await expect.element(page.getByText(/Where should new work in this Space start/)).toBeVisible();

  act(() => updateForkSettings({ spaces: SPACES, activeSpaceId: "elsewhere" }));
  await vi.waitFor(() => expect(target()).toMatch(/New work in\s*Other/));
  await userEvent.click(editor());
  await typeTo(/New work in\s*Other/, "Elsewhere");
  expect(typed()).toBe("Elsewhere");

  act(() => updateForkSettings({ activeSpaceId: "studio" }));
  await vi.waitFor(() => {
    expect(target()).toMatch(/New work in\s*render/);
    expect(typed()).toBe("Studio only");
  });
});

it("answers once for a double click, and not for a held key", async () => {
  await using _env = await mountDesk({
    holdCommand: (command) => "text" in command && command.text.startsWith("Board copy"),
  });
  await row(/Send the launch note\?/).click();
  const send = page.getByRole("button", { name: /^Send it/ });
  await expect.element(send).toBeVisible();
  await userEvent.dblClick(send);
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board copy: Send it"]));
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "2", code: "Digit2", repeat: true, bubbles: true }),
  );
  await act(acceptPendingCommand);
  await vi.waitFor(() => expect(list().element().textContent).not.toMatch(/Hold\s*2/));
  expect(messages()).toHaveLength(1);
});

it("puts a failed send back in its own target's draft", async () => {
  await using _env = await mountDesk({
    holdCommand: (command) => "text" in command && command.text === "Goes nowhere",
  });
  await row(/Thread reply/).click();
  await typeTo(/Reply to/, "Goes nowhere");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(messages()).toHaveLength(1), { timeout: 5000 });
  await row(/Send the launch note\?/).click();
  await typeTo(/Answer/, "Mine");
  await act(() => rejectPendingCommand("The machine is full."));
  await vi.waitFor(() =>
    expect(
      useComposerDraftStore.getState().getComposerDraft({
        environmentId: ENVIRONMENT_ID,
        threadId: REPLY_THREAD.id,
      })?.prompt,
    ).toBe("Goes nowhere"),
  );
  expect(typed()).toBe("Mine");
});

const REQUEST_AT = DateTime.makeUnsafe("2026-03-17T19:13:00.000Z");
/** A thread whose agent wants to run a command, described or not. */
function threadAskingApproval(name: string, prompt: string | undefined): FakeThread {
  const thread = threadWithHistory(name, 1);
  const requestId = RuntimeRequestId.make(`${name}-request`);
  const nodeId = NodeId.make(`${name}-node`);
  return {
    ...thread,
    working: "waiting",
    items: [
      ...thread.items,
      {
        id: TurnItemId.make(`${name}-item`),
        threadId: thread.id,
        runId: thread.runs[0]!.id,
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
        ...(prompt === undefined ? {} : { prompt }),
      } as FakeThread["items"][number],
    ],
    runtimeRequests: [
      {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        responseCapability: { type: "live" },
        createdAt: REQUEST_AT,
        resolvedAt: null,
      } as NonNullable<FakeThread["runtimeRequests"]>[number],
    ],
    pendingRuntimeRequest: {
      id: requestId,
      kind: "command",
      createdAt: REQUEST_AT,
      blocking: true,
    },
  };
}

it("shows a whole command to approve in the message box, with neither answer focused", async () => {
  const command = "rm -rf build && vp build --mode production && rsync -a dist/ /srv/site/";
  await using _env = await mountDesk({ threads: [threadAskingApproval("asks", command)] });
  await row(/Thread asks/).click();
  await vi.waitFor(() => expect(target()).toMatch(/Answer\s*Thread asks/));
  const dock = () => document.querySelector("[data-desk-dock]")!;
  await vi.waitFor(() => expect(dock().textContent).toContain(command));
  const focused = document.activeElement?.textContent ?? "";
  expect(focused).not.toMatch(/^(Approve|Deny|Decline)/);
});

it("approves nothing over the message box but the request it names", async () => {
  const lane = {
    ...threadAskingApproval("lane", "vp build --mode production"),
    delegatedTaskOf: REPLY_THREAD.id,
  };
  const deskLane = {
    ...threadAskingApproval("desk-lane", "rm -rf build"),
    delegatedTaskOf: DESK_THREAD.id,
  };
  await using env = await mountDesk({ threads: [lane, deskLane] });
  const approve = () => dockButtons(/Approve/);
  // A thread whose lane waits isn't back yet, so it is opened by its address.
  act(
    () =>
      void env.router.navigate({
        to: "/inbox",
        search: { deskThread: `${ENVIRONMENT_ID}:${REPLY_THREAD.id}` },
      }),
  );
  await vi.waitFor(() => expect(target()).toMatch(/Reply to\s*Thread reply/));
  await userEvent.click(editor());
  await typeTo(/Reply to\s*Thread reply/, "Carry on");
  expect(approve()).toEqual([]);

  act(() => updateFakeThread(threadAskingApproval("desk", "vp deploy")));
  await showAllNeeds();
  await expect.element(row(/vp deploy/)).toBeVisible();
  await row(/Send the launch note\?/).click();
  await typeTo(/Answer\s*Send the launch note\?/, "On Friday");
  expect(approve()).toEqual([]);
  // What is typed is the ask's answer, never a no to that command.
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board copy: On Friday"]), { timeout: 5000 });

  await row(/Thread lane/).click();
  await vi.waitFor(() => {
    expect(target()).toMatch(/Answer\s*Thread lane/);
    expect(approve().length).toBeGreaterThan(0);
  });
});

it("keeps an ask's answers over the message box, and answers with their number", async () => {
  await using _env = await mountDesk();
  const ask = row(/Send the launch note\?/);
  await expect.element(ask).toBeVisible();
  (ask.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(document.querySelector("[data-desk-answers]")).not.toBeNull());
  expect(list().element().querySelector("[data-board-option]")).toBeNull();
  await expect.element(ask).toHaveFocus();
  await userEvent.keyboard("2");
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board copy: Hold"]), { timeout: 5000 });
  await vi.waitFor(() => expect(document.querySelector("[data-desk-answers]")).toBeNull());
  await toNew();
});

it("shows two columns while there is room, one beside an open side, and folds long lists", async () => {
  const [width, height] = [window.innerWidth, window.innerHeight];
  onTestFinished(() => page.viewport(width, height));
  await page.viewport(1440, 900);
  const board = structuredClone(BOARD);
  const extra = board.desks[0]!.items[1]!;
  board.desks[0]!.items.push(
    ...Array.from({ length: 12 }, (_, index) => ({
      ...extra,
      id: `extra-${index}`,
      ask: `Extra ask ${index + 1}`,
    })),
  );
  await using _env = await mountDesk({ board });
  const columns = () =>
    document.querySelector("[data-desk-columns]")?.getAttribute("data-desk-columns");
  const needs = () =>
    page.getByRole("region", { name: "Needs you" }).element().querySelectorAll("[data-desk-row]");
  await vi.waitFor(() => {
    expect(columns()).toBe("2");
    expect(needs()).toHaveLength(10);
  });
  await expect.element(page.getByRole("region", { name: "Moving" })).toBeVisible();

  await row(/Thread reply/).click();
  await typeTo(/Reply to/, "Half");
  await page.getByRole("button", { name: "Show conversation" }).click();
  await vi.waitFor(() => expect(columns()).toBe("1"));
  expect(needs()).toHaveLength(5);
  expect(typed()).toBe("Half");
  await expect.element(row(/Thread reply/)).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: /more: Needs you/ }).click();
  expect(needs().length).toBeGreaterThan(12);
  await page.getByRole("button", { name: "Hide conversation" }).click();
  await vi.waitFor(() => expect(columns()).toBe("2"));
});

it("offers the thread for a request with no text", async () => {
  await using _env = await mountDesk({ threads: [threadAskingApproval("blank", undefined)] });
  await row(/Thread blank/).click();
  await vi.waitFor(() => expect(target()).toMatch(/Answer\s*Thread blank/));
  await expect.element(list().getByRole("button", { name: "Open thread" }).first()).toBeVisible();
  expect(dockButtons(/Approve|Decline/)).toEqual([]);
});

it("drops an approval answered elsewhere, and never puts the thread's next one in its place", async () => {
  const first = threadAskingApproval("asks", "vp build");
  const second = threadAskingApproval("asks", "rm -rf build");
  await using _env = await mountDesk({ threads: [first] });
  await row(/Thread asks/).click();
  await vi.waitFor(() => expect(dockButtons(/Approve/)).toHaveLength(1));
  const next = {
    ...second,
    items: [
      ...first.items.slice(0, -1),
      {
        ...second.items.at(-1)!,
        id: TurnItemId.make("asks-item-2"),
        requestId: RuntimeRequestId.make("asks-request-2"),
      } as FakeThread["items"][number],
    ],
    runtimeRequests: [
      {
        ...second.runtimeRequests![0]!,
        id: RuntimeRequestId.make("asks-request-2"),
      },
    ],
    pendingRuntimeRequest: {
      ...second.pendingRuntimeRequest!,
      id: RuntimeRequestId.make("asks-request-2"),
    },
  } as FakeThread;
  await userEvent.click(editor());
  await typeTo(/Answer\s*Thread asks/, "Only on staging");
  act(() => updateFakeThread(next, { detail: true }));
  await vi.waitFor(() => expect(target()).toMatch(/Reply to\s*Thread asks/));
  expect(dockButtons(/Approve/)).toEqual([]);
  await expect.element(page.getByText(/What you wrote for it is still here/)).toBeVisible();
  expect(typed()).toBe("");
  await page.getByRole("button", { name: "Show it" }).click();
  await vi.waitFor(() => {
    expect(typed()).toBe("");
    expect(target()).toMatch(/Answer\s*Thread asks/);
    expect(document.querySelector("[data-desk-dock]")!.textContent).toContain("rm -rf build");
    expect(dockButtons(/Approve/)).toHaveLength(1);
  });
});

it("keeps an open approval its own once the thread's history lists an older one first", async () => {
  const older = threadAskingApproval("queue", "vp build");
  const newer = threadAskingApproval("queue", "rm -rf build");
  const newerId = RuntimeRequestId.make("queue-request-2");
  const history = Promise.withResolvers<void>();
  const both = {
    ...older,
    items: [
      ...older.items,
      {
        ...newer.items.at(-1)!,
        id: TurnItemId.make("queue-item-2"),
        requestId: newerId,
        ordinal: 3,
      },
    ],
    runtimeRequests: [
      older.runtimeRequests![0]!,
      {
        ...newer.runtimeRequests![0]!,
        id: newerId,
        createdAt: DateTime.makeUnsafe("2026-03-17T19:14:00.000Z"),
      },
    ],
    pendingRuntimeRequest: { ...newer.pendingRuntimeRequest!, id: newerId },
    // The server's shell names one request, never the older ones.
    officialShell: true,
    detailHeld: history.promise,
  } as FakeThread;
  await using _env = await mountDesk({ threads: [both] });
  act(() =>
    useComposerDraftStore
      .getState()
      .setPrompt({ environmentId: ENVIRONMENT_ID, threadId: both.id }, "Meant as a reply"),
  );
  await row(/Thread queue/).click();
  await vi.waitFor(() => expect(target()).toMatch(/Answer\s*Thread queue/));
  history.resolve();
  await vi.waitFor(() => expect(dockButtons(/Approve/)).toHaveLength(1), { timeout: 5000 });
  // The list goes on to the older one; the open one still waits, with a draft of its own.
  await expect.element(page.getByText(/also waits for your approval/)).toBeVisible();
  expect(document.querySelector("[data-desk-dock]")!.textContent).toContain("rm -rf build");
  expect(target()).toMatch(/Answer\s*Thread queue/);
  expect(typed()).toBe("");
  expect(page.getByText("This was already answered.").query()).toBeNull();
});

/** The threads whose history this device keeps for the next start. */
const keptHistories = () =>
  new Promise<string>((resolve, reject) => {
    const open = indexedDB.open("t3code:connection-runtime");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const keys = open.result.transaction("thread").objectStore("thread").getAllKeys();
      keys.onsuccess = () => {
        open.result.close();
        resolve(keys.result.join("\n"));
      };
    };
  });

it("answers a new approval while the thread's history kept on this device still asks the last one", async () => {
  const last = threadAskingApproval("kept", "vp build");
  const next = threadAskingApproval("kept", "rm -rf build");
  const id = RuntimeRequestId.make("kept-request-2");
  {
    await using _before = await mountDesk({ threads: [last] });
    await row(/Thread kept/).click();
    await vi.waitFor(() => expect(dockButtons(/Approve/)).toHaveLength(1));
    await expect.poll(keptHistories, { timeout: 5000 }).toContain(last.id);
  }
  await using _env = await mountDesk({
    threads: [
      {
        ...next,
        runtimeRequests: [{ ...next.runtimeRequests![0]!, id }],
        pendingRuntimeRequest: { ...next.pendingRuntimeRequest!, id },
        detailHeld: new Promise<void>(() => {}),
      },
    ],
  });
  await row(/Thread kept/).click();
  await vi.waitFor(() => expect(target()).toMatch(/Thread kept/));
  expect(target()).toMatch(/Answer\s*Thread kept/);
});

it("keeps an unsent answer where it was going when another device answers elsewhere", async () => {
  const board = structuredClone(BOARD);
  await using _env = await mountDesk({ board });
  await row(/Send the launch note\?/).click();
  await typeTo(/Answer/, "Only on Friday");
  const at = "2026-12-01T16:00:00.000Z";
  Object.assign(board.desks[0]!.items[1]!, {
    status: "working",
    turn: "bot",
    turnSince: at,
    turns: [
      {
        at,
        by: "josh",
        kind: "message",
        text: "Hold",
        thread: `${ENVIRONMENT_ID}/${OTHER_THREAD.id}`,
        messageId: "elsewhere",
      },
    ],
  });
  await refreshBoard();
  await vi.waitFor(() => expect(target()).toMatch(/Follow up on/));
  // Any other way to it looks its thread up again.
  act(() => countSplitOpen());
  await expect.element(page.getByText(/answers go to another thread now/)).toBeVisible();
  const draftOver = (threadId: typeof DESK_THREAD.id) =>
    useComposerDraftStore
      .getState()
      .getComposerDraft(
        queuedRunEditDraftId({ environmentId: ENVIRONMENT_ID, threadId }, "inbox:studio/copy"),
      )?.prompt ?? "";
  expect(draftOver(DESK_THREAD.id)).toBe("Only on Friday");
  await page.getByRole("button", { name: "Answer there" }).click();
  await vi.waitFor(() => expect(draftOver(OTHER_THREAD.id)).toBe("Only on Friday"));
  expect(messages()).toEqual([]);
});

it("keeps an answer that was to start a thread when the ask names one, until the user moves it", async () => {
  const board = structuredClone(BOARD) as {
    desks: Array<Omit<(typeof BOARD)["desks"][number], "thread"> & { thread?: string }>;
  };
  delete board.desks[0]!.thread;
  // The project an answer of its starts a thread in, matched by name.
  board.desks[0]!.name = "render";
  await using _env = await mountDesk({ board });
  await row(/Send the launch note\?/).click();
  await vi.waitFor(() => expect(target()).toMatch(/starts a new thread/));
  const field = page.getByRole("textbox", { name: "Reply" });
  await expect.element(field).toHaveFocus();
  await userEvent.keyboard("Only on Friday");
  board.desks[0]!.thread = `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`;
  await refreshBoard();
  await expect.element(page.getByText(/answers go somewhere else now/)).toBeVisible();
  await expect.element(page.getByText("Only on Friday")).toBeVisible();
  // Leaving it and coming back is no yes to the new place.
  await row(/Thread reply/).click();
  await vi.waitFor(() => expect(target()).toMatch(/Reply to/));
  await row(/Send the launch note\?/).click();
  await expect.element(page.getByText(/answers go somewhere else now/)).toBeVisible();
  expect(typed()).toBe("");
  expect(messages()).toEqual([]);
  await page.getByRole("button", { name: "Answer there" }).click();
  await vi.waitFor(() => expect(typed()).toBe("Only on Friday"));
  expect(messages()).toEqual([]);
});

it("offers what was typed for an ask that starts a thread to new work once the ask closes", async () => {
  const board = structuredClone(BOARD) as {
    desks: Array<Omit<(typeof BOARD)["desks"][number], "thread"> & { thread?: string }>;
  };
  delete board.desks[0]!.thread;
  board.desks[0]!.name = "render";
  await using _env = await mountDesk({ board });
  await row(/Send the launch note\?/).click();
  await expect.element(page.getByRole("textbox", { name: "Reply" })).toHaveFocus();
  await userEvent.keyboard("Only on Friday");
  board.desks[0]!.items.splice(1, 1);
  await refreshBoard();
  await expect.element(page.getByText(/This ask closed while you were writing/)).toBeVisible();
  await page.getByRole("button", { name: "Use it for new work" }).click();
  await vi.waitFor(() => {
    expect(target()).toMatch(/New work in\s*render/);
    expect(typed()).toBe("Only on Friday");
  });
  expect(messages()).toEqual([]);
});

it("leaves a closed ask's text where it is while new work has a draft, also once its row is gone", async () => {
  const board = structuredClone(BOARD) as {
    desks: Array<Omit<(typeof BOARD)["desks"][number], "thread"> & { thread?: string }>;
  };
  delete board.desks[0]!.thread;
  board.desks[0]!.name = "render";
  await using env = await mountDesk({ board });
  await userEvent.click(editor());
  await typeTo(/New work in/, "Order paint");
  await row(/Send the launch note\?/).click();
  await expect.element(page.getByRole("textbox", { name: "Reply" })).toHaveFocus();
  await userEvent.keyboard("Only on Friday");
  board.desks[0]!.items.splice(1, 1);
  await refreshBoard();
  await expect.element(page.getByText(/This ask closed while you were writing/)).toBeVisible();
  await page.getByRole("button", { name: "Use it for new work" }).click();
  await expect.element(page.getByText(/New work already has a draft/)).toBeVisible();
  await expect.element(page.getByText("Only on Friday")).toBeVisible();
  expect(localStorage.getItem("t3code:fork:board-reply:studio/copy")).toContain("Only on Friday");

  await row(/How much budget/).click();
  await vi.waitFor(() => expect(target()).toMatch(/How much budget/));
  await act(() => env.router.navigate({ to: "/inbox", search: { inboxItem: "studio/copy" } }));
  await expect.element(page.getByText("Only on Friday")).toBeVisible();
  act(() => {
    const store = useComposerDraftStore.getState();
    for (const [key, draft] of Object.entries(store.draftsByThreadKey)) {
      if (draft?.prompt === "Order paint") store.setPrompt(DraftId.make(key), "");
    }
  });
  await page.getByRole("button", { name: "Use it for new work" }).click();
  await vi.waitFor(() => {
    expect(target()).toMatch(/New work in\s*render/);
    expect(typed()).toBe("Only on Friday");
  });
  expect(messages()).toEqual([]);
});

it("asks before an answer goes out once the machine can't say which Boards it has", async () => {
  await using _env = await mountDesk();
  await row(/Send the launch note\?/).click();
  await expect.element(page.getByRole("button", { name: /^Send it/ })).toBeVisible();
  using _asleep = answerRpc(WS_METHODS.projectsReadFile, () => Effect.die("asleep"));
  await refreshBoard();
  await expect.element(page.getByText(/Couldn't load the board/)).toBeVisible();
  await page.getByRole("button", { name: /^Send it/ }).click();
  await expect
    .element(page.getByRole("alertdialog", { name: "Send without checking this ask?" }))
    .toBeVisible();
  expect(messages()).toEqual([]);
});

it("sends an answer though another Board on its machine can't be read", async () => {
  await using _env = await mountDesk({ secondBoard: () => null });
  await row(/Send the launch note\?/).click();
  await page.getByRole("button", { name: /^Send it/ }).click();
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board copy: Send it"]), { timeout: 5000 });
});

it("asks before an answer goes out on a Board it can't read, and keeps what was typed", async () => {
  const board: typeof BOARD & { toJSON?: () => unknown } = structuredClone(BOARD);
  await using _env = await mountDesk({ board });
  await row(/Send the launch note\?/).click();
  await typeTo(/Answer/, "Only on Friday");
  board.toJSON = () => undefined;
  clockAhead += 60_000;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => new Date().getTime() + clockAhead);
  onTestFinished(() => clock.mockRestore());
  const dialog = page.getByRole("alertdialog", { name: "Send without checking this ask?" });

  await userEvent.keyboard("{Enter}");
  await expect.element(dialog).toBeVisible();
  // Another ask can be on screen by now, so it says which one, where to and what.
  for (const part of ["Ask: Send the launch note?", "Goes to: Thread desk", "Only on Friday"]) {
    expect(dialog.element().textContent).toContain(part);
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await vi.waitFor(() => expect(typed()).toBe("Only on Friday"));
  expect(messages()).toEqual([]);

  // A button's answer asks as well, and goes out once.
  await page.getByRole("button", { name: /^Send it/ }).click();
  await expect.element(dialog).toBeVisible();
  expect(dialog.element().textContent).toContain("Your answer: Send it");
  expect(messages()).toEqual([]);
  await dialog.getByRole("button", { name: "Send anyway" }).click();
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Board copy: Send it"]), { timeout: 5000 });
});

it("holds an answer when its thread goes, though the desk has another", async () => {
  const board = structuredClone(BOARD);
  const link = `t3-thread://v2/${ENVIRONMENT_ID}/${REPLY_THREAD.id}`;
  Object.assign(board.desks[0]!.items[1]!, { thread: link });
  await using _env = await mountDesk({ board });
  await row(/Send the launch note\?/).click();
  await typeTo(/Answer\s*Send the launch note\?/, "Hold it");
  act(() => updateFakeThread({ ...REPLY_THREAD, deleted: true }, { detail: true }));
  await expect.element(page.getByText(/What you wrote is still here/)).toBeVisible();
  await expect.element(page.getByText("Hold it")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  expect(messages()).toEqual([]);
});

it("shows an ask's conversation, and leaves a running thread unread until its own is shown", async () => {
  const running = { ...threadWithHistory("long", 1), working: "running" as const };
  await using env = await mountDesk({ threads: [running] });
  await row(/Send the launch note\?/).click();
  await vi.waitFor(() => expect(target()).toMatch(/Answer/));
  await page.getByRole("button", { name: "Show conversation" }).click();
  await expect.element(page.getByText("desk: question 0")).toBeVisible();
  await page.getByRole("button", { name: "Hide conversation" }).click();

  const visits = () =>
    dispatchedCommands().filter(
      (command) => command.type === "thread.visit" && command.threadId === running.id,
    );
  act(
    () =>
      void env.router.navigate({
        to: "/inbox",
        search: { deskThread: `${ENVIRONMENT_ID}:${running.id}` },
      }),
  );
  await vi.waitFor(() => expect(target()).toMatch(/Reply to\s*Thread long/));
  await userEvent.click(editor());
  await typeTo(/Reply to/, "Also this");
  expect(visits()).toEqual([]);
});

it("answers no ask with a digit pressed inside another open row", async () => {
  await using _env = await mountDesk();
  await row(/How much budget/).click();
  const history = list().getByText("History");
  await expect.element(history).toBeVisible();
  await row(/Send the launch note\?/).click();
  await vi.waitFor(() => expect(target()).toMatch(/Answer\s*Send the launch note\?/));
  history.element().closest("summary")!.focus();
  await userEvent.keyboard("1");
  await row(/How much budget/).click();
  await vi.waitFor(() => expect(target()).toMatch(/Answer\s*How much budget/));
  expect(messages()).toEqual([]);
});

it("never reads a longer answer's row before it is opened, and keeps an opened row in place once read", async () => {
  await using _env = await mountDesk();
  expect(document.querySelector("[data-desk-answer]")).toBeNull();
  const reply = row(/Thread reply/);
  await reply.click();
  await vi.waitFor(() => expect(document.querySelector("[data-desk-answer]")).not.toBeNull());
  const top = reply.element().getBoundingClientRect().top;
  act(() => updateFakeThread({ ...REPLY_THREAD, unseenReply: undefined } as unknown as FakeThread));
  await vi.waitFor(() => expect(reply.element().getBoundingClientRect().top).toBe(top));
  await expect.element(reply).toHaveAttribute("aria-expanded", "true");
});

it("steps back once per Escape: the side, the message box, then the row", async () => {
  await using env = await mountDesk();
  await row(/Thread reply/).click();
  await typeTo(/Reply to/, "Half a thought");
  await page.getByRole("button", { name: "Show conversation" }).click();
  await vi.waitFor(() =>
    expect(page.getByRole("button", { name: "Hide conversation" }).query()).not.toBeNull(),
  );
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() =>
    expect(page.getByRole("button", { name: "Hide conversation" }).query()).toBeNull(),
  );
  await vi.waitFor(() => expect(inComposer()).toBe(true));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() =>
    expect(document.activeElement?.closest("[data-inbox-row]")).not.toBeNull(),
  );
  expect(target()).toMatch(/Reply to/);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(target()).toMatch(/New work in/));
  expect(env.router.state.location.pathname).toBe("/inbox");
  await row(/Thread reply/).click();
  await vi.waitFor(() => expect(typed()).toBe("Half a thought"));
});

it("writes nothing to a thread that only looks related until it is picked", async () => {
  const winch: FakeThread = { ...threadWithHistory("winch", 1), title: "Repair the crane winch" };
  await using _env = await mountDesk({ threads: [winch] });
  await userEvent.click(editor());
  await typeTo(/New work in/, "Order parts for the crane winch");
  const offer = page.getByRole("button", { name: "Continue a thread?" });
  await expect.element(offer).toBeVisible();
  expect(target()).toMatch(/New work in/);
  await offer.click();
  await page.getByRole("menuitem", { name: "Repair the crane winch" }).click();
  await typeTo(/Reply to\s*Repair the crane winch/, "");
  expect(typed()).toBe("Order parts for the crane winch");
  await toNew();
  await vi.waitFor(() => expect(typed()).toBe(""));
});

it("says a machine is offline, keeps what is typed and sends nothing until it is back", async () => {
  await using _env = await mountDesk();
  await row(/Thread reply/).click();
  await typeTo(/Reply to/, "For later");
  const offline = takeOffline(
    new ConnectionTransientError({ reason: "network", detail: "The machine is asleep." }),
  );
  await vi.waitFor(() => expect(target()).toMatch(/\(offline\)/));
  await userEvent.click(editor());
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(typed()).toBe("For later"));
  expect(messages()).toEqual([]);
  offline[Symbol.dispose]();
  await vi.waitFor(() => expect(target()).not.toMatch(/\(offline\)/), { timeout: 8000 });
  expect(typed()).toBe("For later");
});
