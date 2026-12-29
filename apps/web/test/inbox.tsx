// The Inbox browser tests' mount: a small fake environment, its Board, and the app on it. The test
// file still mocks client-runtime's connection driver itself, since `vi.mock` hoists per file.
import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ThreadJumpKeybindingCommand } from "@t3tools/contracts/keybindings";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import type { ProjectReadFileInput, ProjectWriteFileInput } from "@t3tools/contracts/project";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  compileResolvedKeybindingRule,
} from "@t3tools/shared/keybindings";
import * as Effect from "effect/Effect";
import { expect, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import { useComposerDraftStore } from "~/composerDraftStore";
import { __isBoardReadingForTests, __resetBoardDataForTests } from "~/fork/boardData";
import { DEFAULT_FORK_SETTINGS, updateForkSettings, type InboxLayout } from "~/fork/forkSettings";
import { DEFAULT_INBOX_SHORTCUTS, type InboxShortcuts } from "~/fork/inboxShortcuts.logic";
import { useInboxUiStore } from "~/fork/inboxUiStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeThread,
} from "./fakeEnvironment";
import { render } from "./render";

export const DESK_THREAD = threadWithHistory("desk", 1);
export const OTHER_THREAD = threadWithHistory("other", 1);
// Finished after its last visit, so its reply is unseen.
export const REPLY_THREAD = { ...threadWithHistory("reply", 1), unseenReply: true as const };
export const DESK_LINK = `t3-thread://v2/${ENVIRONMENT_ID}/${DESK_THREAD.id}`;
export const OTHER_PROJECT = ProjectId.make("project-other");

export const BOARD = {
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

/** How many Board folders were declared so far; the newest is `/inbox-board-<n>`. */
export let boardFolders = 0;

/**
 * The fake environment declares one Board folder and serves `board`, once `held` settles; null
 * declares none. A `second` folder beside it serves its own Board, or fails its read on null.
 * `files` are served by absolute path.
 */
export function declareBoard(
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
export function acceptAttachmentUploads(): Disposable {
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

export const SPACES = [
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

export async function mountInbox(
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
