import { workIndex } from "./milestoneMatching";
import {
  arrangeGoal,
  goalPath,
  milestoneClusters,
  milestoneBrief,
  milestones,
  projectGraph,
  visibleBoardGraph,
} from "./boardMilestones";
import { comparisonSets, readBenchmarkText } from "./readerScores";
import { waitingOwner, boardGraph, boardPath } from "./boardMap";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  boardForEnvironment,
  boardForSpace,
  boardDeskCounts,
  boardItemView,
  boardItemKey,
  boardProjectKey,
  boardSearchFromUrl,
  boardViewSearch,
  boardTagFacets,
  buildBoardModel,
  collectBoardToday,
  countNeedsMe,
  countReadyBoardItems,
  findBoardItem,
  findBoardItemById,
  boardItemThreadRef,
  findDeskThreadRef,
  matchDeskProjects,
  opensFullThread,
  parseBoardItemKey,
  parseBoardThreadHref,
  plainBoardText,
  groupBoardItems,
  NO_TAG_FILTER,
  rankBoardItems,
  type BoardGrouping,
  type BoardTagFilter,
  rewriteBoardThreadLinks,
  type BoardProjectInput,
  type BoardThreadInput,
} from "./board.logic";
import {
  browserBoardCandidates,
  extractBoardDataFromHtml,
  parseBoardPayload,
  parseBoardText,
  type BoardData,
  type BoardDesk,
  type BoardItem,
} from "./boardData";
import {
  collectBoardLinkTokens,
  formatBoardItemLink,
  matchComposerBoardItems,
  parseBoardLinkHref,
  parseBoardLinkSource,
} from "./boardLinks";
import {
  DEFAULT_FORK_SETTINGS,
  FORK_SETTINGS_STORAGE_KEY,
  normalizeBoardSource,
  normalizeBoardUrl,
  readForkSettings,
  updateForkSettings,
} from "./forkSettings";
import { DEFAULT_PANEL_SIZE_SHORTCUTS } from "./panelSizeShortcuts.logic";

const ENV = EnvironmentId.make("env-1");
const OTHER_ENV = EnvironmentId.make("env-2");
const PROJECT = ProjectId.make("project-1");

type Runtime = NonNullable<BoardThreadInput["runtime"]>;

const runtime = (status: Runtime["status"], activityStartedAt?: string): Runtime => ({
  status,
  activeRunId: null,
  ...(activityStartedAt === undefined ? {} : { activityStartedAt }),
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerName: null,
  lastError: null,
  updatedAt: "2026-11-20T00:00:00.000Z",
});

function thread(id: string, overrides: Partial<BoardThreadInput> = {}): BoardThreadInput {
  const threadId = ThreadId.make(id);
  return {
    environmentId: ENV,
    id: threadId,
    projectId: PROJECT,
    title: id,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    archivedAt: null,
    deletedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    hasActionableProposedPlan: false,
    runtime: null,
    updatedAt: "2026-11-20T10:00:00.000Z",
    pinnedAt: null,
    ...overrides,
  };
}

const names = new Map([[boardProjectKey(ENV, PROJECT), "Eagle Eye"]]);
const ids = (rows: ReadonlyArray<{ thread: BoardThreadInput }>) => rows.map((row) => row.thread.id);

describe("buildBoardModel", () => {
  it("puts approvals first, then input and plans, newest first within each", () => {
    const model = buildBoardModel(
      [
        thread("plan", { hasActionableProposedPlan: true, updatedAt: "2026-11-20T12:00:00.000Z" }),
        thread("input-old", { hasPendingUserInput: true, updatedAt: "2026-11-20T09:00:00.000Z" }),
        thread("approval-old", {
          hasPendingApprovals: true,
          updatedAt: "2026-11-20T08:00:00.000Z",
        }),
        thread("input-new", { hasPendingUserInput: true, updatedAt: "2026-11-20T11:00:00.000Z" }),
        thread("approval-new", {
          hasPendingApprovals: true,
          updatedAt: "2026-11-20T10:30:00.000Z",
        }),
        thread("idle"),
      ],
      names,
    );
    expect(ids(model.needsMe)).toEqual([
      "approval-new",
      "approval-old",
      "input-new",
      "input-old",
      "plan",
    ]);
    expect(model.needsMe.map((row) => row.urgency)).toEqual([
      "approval",
      "approval",
      "input",
      "input",
      "plan",
    ]);
    expect(model.needsMeCount).toBe(5);
    expect(model.needsMe[0]?.projectName).toBe("Eagle Eye");
  });

  it("counts a subagent's open request on its parent", () => {
    const model = buildBoardModel(
      [
        thread("parent-input", { pendingSubagentRequest: "user_input" }),
        thread("parent-approval", { pendingSubagentRequest: "approval" }),
      ],
      names,
    );
    expect(model.needsMe.map((row) => [row.thread.id, row.urgency])).toEqual([
      ["parent-approval", "approval"],
      ["parent-input", "input"],
    ]);
  });

  it("lists active threads under Running unless they need the user", () => {
    const model = buildBoardModel(
      [
        thread("running-old", { runtime: runtime("running", "2026-11-20T09:00:00.000Z") }),
        thread("queued", { runtime: runtime("queued", "2026-11-20T09:30:00.000Z") }),
        thread("running-new", { runtime: runtime("starting", "2026-11-20T10:00:00.000Z") }),
        thread("blocked", { runtime: runtime("running"), hasPendingApprovals: true }),
        thread("done", { runtime: runtime("completed") }),
        thread("failed", { runtime: runtime("failed") }),
      ],
      names,
    );
    expect(ids(model.running)).toEqual(["running-new", "queued", "running-old"]);
    expect(ids(model.needsMe)).toEqual(["blocked"]);
  });

  it("holds a proposed plan back while its thread is still working", () => {
    const model = buildBoardModel(
      [thread("planning", { hasActionableProposedPlan: true, runtime: runtime("running") })],
      names,
    );
    expect(ids(model.needsMe)).toEqual([]);
    expect(ids(model.running)).toEqual(["planning"]);
  });

  it("leaves out archived, deleted, subagent and side chat threads", () => {
    const parent = ThreadId.make("parent");
    const threads = [
      thread("archived", { hasPendingApprovals: true, archivedAt: "2026-11-19T00:00:00.000Z" }),
      thread("deleted", { runtime: runtime("running"), deletedAt: "2026-11-19T00:00:00.000Z" }),
      thread("subagent", {
        hasPendingApprovals: true,
        lineage: { parentThreadId: parent, relationshipToParent: "subagent", rootThreadId: parent },
      }),
      thread("side-chat", {
        runtime: runtime("running"),
        lineage: {
          parentThreadId: parent,
          relationshipToParent: "fork",
          rootThreadId: parent,
          sideChat: true,
        },
      }),
      thread("pinned-archived", {
        pinnedAt: "2026-11-19T00:00:00.000Z",
        archivedAt: "2026-11-19T00:00:00.000Z",
      }),
    ];
    const model = buildBoardModel(threads, names);
    expect(model.needsMe).toEqual([]);
    expect(model.running).toEqual([]);
    expect(model.pinned).toEqual([]);
    expect(countNeedsMe(threads)).toBe(0);
  });

  it("lists pinned threads newest pin first, whatever their state", () => {
    const model = buildBoardModel(
      [
        thread("pin-old", { pinnedAt: "2026-11-18T00:00:00.000Z" }),
        thread("pin-new", {
          pinnedAt: "2026-11-19T00:00:00.000Z",
          hasPendingApprovals: true,
          environmentId: OTHER_ENV,
        }),
        thread("unpinned"),
      ],
      names,
    );
    expect(ids(model.pinned)).toEqual(["pin-new", "pin-old"]);
    expect(model.pinned[0]?.projectName).toBeNull();
  });

  it("counts working threads by the rules it is given, without widening Needs me or Pinned", () => {
    const parent = ThreadId.make("parent");
    const lane = thread("lane", {
      lineage: { parentThreadId: parent, relationshipToParent: "subagent", rootThreadId: parent },
      hasPendingUserInput: true,
      pinnedAt: "2026-11-19T00:00:00.000Z",
    });
    const waiting = thread("waiting", { runtime: runtime("waiting") });
    const threads = [lane, waiting, thread("idle")];
    const working = new Set(["lane", "waiting"]);
    const model = buildBoardModel(threads, names, {
      listed: (candidate) => candidate.id === lane.id,
      running: (candidate) => working.has(candidate.id),
    });
    expect(ids(model.running)).toEqual(["lane", "waiting"]);
    expect(model.needsMe).toEqual([]);
    expect(model.pinned).toEqual([]);
    expect(ids(buildBoardModel(threads, names).running)).toEqual(["waiting"]);
  });

  it("counts what Needs Me lists", () => {
    const threads = [
      thread("a", { hasPendingApprovals: true }),
      thread("b", { hasPendingUserInput: true }),
      thread("c", { runtime: runtime("running") }),
    ];
    expect(countNeedsMe(threads)).toBe(buildBoardModel(threads, names).needsMeCount);
  });
});

describe("boardSearchFromUrl", () => {
  it("returns only Home drill-downs to Home, including through All and map", () => {
    const today = boardViewSearch({ boardView: "home" }, "today");
    const all = boardViewSearch(today, "all");
    expect(boardSearchFromUrl({ ...all })).toEqual({ boardFrom: "home" });
    expect(boardViewSearch(all, "map").boardFrom).toBe("home");
    expect(boardViewSearch(today, "home").boardFrom).toBeUndefined();
    expect(boardViewSearch({}, "running").boardFrom).toBeUndefined();
    expect(boardSearchFromUrl({ boardView: "home", boardFrom: "home" })).toEqual({
      boardView: "home",
    });
    expect(boardSearchFromUrl({ boardFrom: "other" })).toEqual({});
  });

  it("keeps known views and drops the default", () => {
    expect(boardSearchFromUrl({ boardView: "running" })).toEqual({ boardView: "running" });
    expect(boardSearchFromUrl({ boardView: "all" })).toEqual({});
    expect(boardSearchFromUrl({ boardView: "nope" })).toEqual({});
  });

  it("keeps the desk filter and drops the old panel selection keys", () => {
    expect(
      boardSearchFromUrl({
        boardView: "today",
        boardDesk: "chief",
        boardItem: "chief/cliproxyUpdate",
        boardPane: "chat",
        boardEnvironmentId: "env",
        boardThreadId: "t",
      }),
    ).toEqual({ boardView: "today", boardDesk: "chief" });
    expect(boardSearchFromUrl({ boardDesk: "" })).toEqual({});
  });
});

describe("opensFullThread", () => {
  it("opens full screen with Command or Control held", () => {
    expect(opensFullThread({ metaKey: true, ctrlKey: false })).toBe(true);
    expect(opensFullThread({ metaKey: false, ctrlKey: true })).toBe(true);
    expect(opensFullThread({ metaKey: false, ctrlKey: false })).toBe(false);
  });
});

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    values,
  };
}

describe("normalizeBoardUrl", () => {
  it("accepts trimmed http and https URLs", () => {
    expect(normalizeBoardUrl("  https://host:8447/  ")).toBe("https://host:8447/");
    expect(normalizeBoardUrl("http://127.0.0.1:8447/")).toBe("http://127.0.0.1:8447/");
  });

  it("rejects empty, relative and non-web URLs", () => {
    expect(normalizeBoardUrl("")).toBeNull();
    expect(normalizeBoardUrl("   ")).toBeNull();
    expect(normalizeBoardUrl("host:8447")).toBeNull();
    expect(normalizeBoardUrl("/board")).toBeNull();
    expect(normalizeBoardUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeBoardUrl("file:///etc/passwd")).toBeNull();
  });
});

describe("normalizeBoardSource", () => {
  it("accepts web URLs, file URLs and absolute or home paths", () => {
    expect(normalizeBoardSource(" https://host:8447/ ")).toBe("https://host:8447/");
    expect(normalizeBoardSource("http://127.0.0.1:8447/")).toBe("http://127.0.0.1:8447/");
    expect(normalizeBoardSource("file:///Users/me/dev/bot/.board/data.json")).toBe(
      "file:///Users/me/dev/bot/.board/data.json",
    );
    expect(normalizeBoardSource("/Users/me/dev/bot/.board")).toBe("/Users/me/dev/bot/.board");
    expect(normalizeBoardSource("~/dev/bot/.board")).toBe("~/dev/bot/.board");
  });

  it("rejects other schemes and relative paths", () => {
    expect(normalizeBoardSource("")).toBeNull();
    expect(normalizeBoardSource("javascript:alert(1)")).toBeNull();
    expect(normalizeBoardSource("ftp://host/board")).toBeNull();
    expect(normalizeBoardSource("dev/bot/.board")).toBeNull();
    expect(normalizeBoardSource("~someone/board")).toBeNull();
    expect(normalizeBoardSource("file:///")).toBeNull();
  });
});

describe("fork settings storage", () => {
  it("reads defaults when nothing or garbage is stored", () => {
    expect(readForkSettings(memoryStorage())).toEqual(DEFAULT_FORK_SETTINGS);
    expect(readForkSettings(memoryStorage({ [FORK_SETTINGS_STORAGE_KEY]: "{not json" }))).toEqual(
      DEFAULT_FORK_SETTINGS,
    );
    expect(readForkSettings(null)).toEqual(DEFAULT_FORK_SETTINGS);
  });

  it("falls back per field when a stored field has the wrong type", () => {
    const storage = memoryStorage({
      [FORK_SETTINGS_STORAGE_KEY]: JSON.stringify({ boardEnabled: "yes", boardUrl: "https://b/" }),
    });
    expect(readForkSettings(storage)).toEqual({
      ...DEFAULT_FORK_SETTINGS,
      boardUrl: "https://b/",
    });
  });

  it("persists updates on top of what is stored", () => {
    const storage = memoryStorage();
    updateForkSettings({ boardUrl: "https://board.example/" }, storage);
    updateForkSettings({ openBoardOnLaunch: true }, storage);
    const expected = {
      boardEnabled: true,
      boardUrl: "https://board.example/",
      boardFileProject: "",
      boardFilePath: "",
      openBoardOnLaunch: true,
      collapseAgentTurns: true,
      sidebarHierarchyEnabled: true,
      sidebarFilterPresets: [],
      threadPlacementOverrides: {},
      spacesEnabled: true,
      spaces: [],
      defaultSpaceId: null,
      activeSpaceId: null,
      composerProjectMentions: true,
      hideComposerWorkspaceFiles: true,
      disableHistorySwipeNavigation: true,
      openInSidePanelOnClick: true,
      panelSizeShortcuts: DEFAULT_PANEL_SIZE_SHORTCUTS,
    };
    expect(readForkSettings(storage)).toEqual(expected);
    expect(JSON.parse(storage.values.get(FORK_SETTINGS_STORAGE_KEY) ?? "null")).toEqual(expected);
  });
  it("keeps the routine bot update folding switch", () => {
    const storage = memoryStorage();
    expect(readForkSettings(storage).collapseAgentTurns).toBe(true);
    updateForkSettings({ collapseAgentTurns: false }, storage);
    expect(readForkSettings(storage).collapseAgentTurns).toBe(false);
    const garbage = memoryStorage({
      [FORK_SETTINGS_STORAGE_KEY]: JSON.stringify({ collapseAgentTurns: "no" }),
    });
    expect(readForkSettings(garbage).collapseAgentTurns).toBe(true);
  });
});

describe("the Board's sidebar row", () => {
  const stored = (value: unknown) =>
    memoryStorage({ [FORK_SETTINGS_STORAGE_KEY]: JSON.stringify(value) });

  it("shows by default and follows boardEnabled", () => {
    expect(readForkSettings(memoryStorage()).boardEnabled).toBe(true);
    expect(readForkSettings(stored({ boardEnabled: false })).boardEnabled).toBe(false);
    const storage = memoryStorage();
    updateForkSettings({ boardEnabled: false }, storage);
    expect(readForkSettings(storage).boardEnabled).toBe(false);
  });

  it("stays hidden on a Mac that hid it in the old Sidebar pages list", () => {
    const storage = stored({
      sidebarPages: [
        { id: "pull-requests", visible: true },
        { id: "board", visible: false },
        { id: "issues", visible: false },
      ],
      boardUrl: "~/dev/bot/.board",
      spacesEnabled: false,
    });
    expect(readForkSettings(storage)).toMatchObject({
      boardEnabled: false,
      boardUrl: "~/dev/bot/.board",
      spacesEnabled: false,
    });
    expect(
      readForkSettings(
        stored({ boardEnabled: true, sidebarPages: [{ id: "board", visible: false }] }),
      ).boardEnabled,
    ).toBe(false);
  });

  it("ignores old Sidebar pages entries that do not name the Board, and the Bot Dock switch", () => {
    const storage = stored({
      sidebarPages: ["board", { id: "board", visible: "no" }, { id: "issues", visible: false }],
      boardEnabled: false,
      botDockEnabled: false,
      composerProjectMentions: false,
    });
    const settings = readForkSettings(storage);
    expect(settings).toMatchObject({ boardEnabled: false, composerProjectMentions: false });
    expect(settings).not.toHaveProperty("sidebarPages");
    expect(settings).not.toHaveProperty("botDockEnabled");
    expect(readForkSettings(stored({ sidebarPages: "board" })).boardEnabled).toBe(true);
  });

  it("drops the old fields on the next save and keeps the rest", () => {
    const storage = stored({
      sidebarPages: [{ id: "board", visible: false }],
      botDockEnabled: true,
      hideComposerWorkspaceFiles: false,
    });
    updateForkSettings({ openBoardOnLaunch: true }, storage);
    const saved = JSON.parse(storage.values.get(FORK_SETTINGS_STORAGE_KEY) ?? "null");
    expect(saved).toMatchObject({
      boardEnabled: false,
      openBoardOnLaunch: true,
      hideComposerWorkspaceFiles: false,
    });
    expect(saved).not.toHaveProperty("sidebarPages");
    expect(saved).not.toHaveProperty("botDockEnabled");
  });
});

function item(id: string, overrides: Partial<BoardItem> = {}): BoardItem {
  return {
    id,
    type: "do",
    ask: `Ask ${id}`,
    when: "now",
    unblocks: [],
    banner: null,
    path: `/home/bots/chief/open/${id}.md`,
    body: "",
    checked: null,
    rank: 0,
    reach: 0,
    domain: null,
    labels: [],
    summary: "",
    options: [],
    thread: null,
    details: null,
    startsAt: null,
    folds: [],
    status: null,
    ...overrides,
  };
}

function desk(slug: string, items: BoardItem[], overrides: Partial<BoardDesk> = {}): BoardDesk {
  return {
    name: slug.charAt(0).toUpperCase() + slug.slice(1),
    slug,
    items,
    rows: [],
    today: [],
    errors: [],
    domains: [],
    labels: [],
    thread: null,
    ...overrides,
  };
}

const board = (...desks: BoardDesk[]): BoardData => ({ built: "2026-11-25T10:00:00-06:00", desks });

describe("parseBoardPayload", () => {
  it("reads board.py's page data and drops malformed entries", () => {
    const parsed = parseBoardPayload({
      built: "2026-11-25T10:17:51-06:00",
      desks: [
        {
          name: "Eagle Eye",
          slug: "eagle-eye",
          items: [
            {
              id: "agentTestChecks",
              type: "decide",
              ask: "Let an agent run checks?",
              when: "anytime",
              unblocks: ["EAG-1", 3],
              banner: null,
              path: "/home/josh/bots/eagle-eye/open/agent-test-checks.md",
              body: "# Body",
              checked: "2026-11-24T22:03:00-06:00",
              rank: 9,
              reach: 2,
              summary: "Checks take an hour by hand. ",
              options: [{ label: "Yes", recommended: true }, { label: "No" }, { label: "" }, 4],
              thread: "t3-thread://v2/bots/thread-1",
              details: "Run `vp check`.",
              folds: [{ title: "History", text: "Asked twice." }, { text: "no title" }],
            },
            { id: "legacy", options: "Ship it* | Wait |  " },
            { type: "do" },
            "nonsense",
          ],
          rows: [{ id: "EAG-1", url: null, section: "s", cols: ["id"], cells: ["EAG-1"] }],
          today: [{ t: "2026-11-25T01:25:00-06:00", text: "Zach answered" }, { t: 1 }],
          errors: ["work.md: x"],
        },
        { items: [] },
      ],
    });
    expect(parsed?.built).toBe("2026-11-25T10:17:51-06:00");
    expect(parsed?.desks).toHaveLength(1);
    const [eagle] = parsed!.desks;
    expect(eagle?.items).toEqual([
      {
        id: "agentTestChecks",
        type: "decide",
        ask: "Let an agent run checks?",
        when: "anytime",
        unblocks: ["EAG-1"],
        banner: null,
        path: "/home/josh/bots/eagle-eye/open/agent-test-checks.md",
        body: "# Body",
        checked: "2026-11-24T22:03:00-06:00",
        rank: 9,
        reach: 2,
        domain: null,
        labels: [],
        summary: "Checks take an hour by hand.",
        options: [
          { label: "Yes", recommended: true },
          { label: "No", recommended: false },
        ],
        thread: "t3-thread://v2/bots/thread-1",
        details: "Run `vp check`.",
        startsAt: null,
        folds: [{ title: "History", text: "Asked twice." }],
        status: null,
      },
      expect.objectContaining({
        id: "legacy",
        summary: "",
        options: [
          { label: "Ship it", recommended: true },
          { label: "Wait", recommended: false },
        ],
        thread: null,
        details: null,
        startsAt: null,
        folds: [],
      }),
    ]);
    expect(eagle?.domains).toEqual([]);
    expect(eagle?.labels).toEqual([]);
    expect(eagle?.rows[0]).toMatchObject({ id: "EAG-1", blockedBy: [], unblocks: [] });
    expect(eagle?.today).toEqual([{ t: "2026-11-25T01:25:00-06:00", text: "Zach answered" }]);
    expect(eagle?.errors).toEqual(["work.md: x"]);
  });

  it("reads a desk's domains and labels and each item's tags, dropping malformed ones", () => {
    const parsed = parseBoardPayload({
      built: "",
      desks: [
        {
          name: "Work",
          slug: "work",
          domains: [
            { slug: "web", label: "Web app", color: "#2563eb" },
            { slug: "ops", color: "red;background:url(x)" },
            { label: "No slug" },
            "web",
          ],
          labels: ["send", 2, "review"],
          items: [
            { id: "tagged", domain: "web", labels: ["send", null, "review"] },
            { id: "untagged", domain: "" },
          ],
        },
      ],
    });
    const [work] = parsed!.desks;
    expect(work?.domains).toEqual([
      { slug: "web", label: "Web app", color: "#2563eb" },
      { slug: "ops", label: "ops", color: "#8b8b93" },
    ]);
    expect(work?.labels).toEqual(["send", "review"]);
    expect(work?.items.map((entry) => [entry.domain, entry.labels])).toEqual([
      ["web", ["send", "review"]],
      [null, []],
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads an item with a start time as anytime before it and now from then on", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T14:00:00-06:00"));
    const parsed = parseBoardPayload({
      built: "",
      desks: [
        {
          name: "Work",
          slug: "work",
          items: [
            { id: "soon", when: "now", startsAt: "2026-12-15T14:01:00-06:00" },
            { id: "started", when: "anytime", startsAt: "2026-12-15T13:59:00-06:00" },
            { id: "garbled", when: "anytime", startsAt: "not a time" },
            { id: "plain", when: "later" },
          ],
        },
      ],
    });
    expect(parsed!.desks[0]?.items.map((entry) => [entry.id, entry.when])).toEqual([
      ["soon", "anytime"],
      ["started", "now"],
      ["garbled", "anytime"],
      ["plain", "later"],
    ]);
    expect(parsed!.desks[0]?.items[2]?.startsAt).toBeNull();
  });

  it("rejects payloads without desks", () => {
    expect(parseBoardPayload(null)).toBeNull();
    expect(parseBoardPayload({ built: "x" })).toBeNull();
    expect(parseBoardPayload([])).toBeNull();
  });
});

describe("board page fallback", () => {
  const data = { built: "2026-11-25T10:00:00-06:00", desks: [{ name: "Chief", slug: "chief" }] };

  it("pulls the embedded DATA line out of board.py's index.html", () => {
    const html = [
      "<!doctype html><script>",
      `const DATA = ${JSON.stringify({ ...data, note: "</script>" }).replace("</", "<\\/")};`,
      'const DESK_COLORS = ["#6b7cff"];',
      "</script>",
    ].join("\n");
    expect(extractBoardDataFromHtml(html)).toEqual({ ...data, note: "</script>" });
    expect(parseBoardText(html)?.desks.map((entry) => entry.slug)).toEqual(["chief"]);
  });

  it("reads data.json and ignores the unfilled template", () => {
    expect(parseBoardText(JSON.stringify(data))?.desks).toHaveLength(1);
    expect(parseBoardText("const DATA = /*DATA*/null;\n")).toBeNull();
    expect(parseBoardText("<html></html>")).toBeNull();
  });

  it("tries data.json before the page for a folder URL in a browser", () => {
    expect(browserBoardCandidates("https://host:8447/")).toEqual([
      "https://host:8447/data.json",
      "https://host:8447/",
    ]);
    expect(browserBoardCandidates("https://host/board/index.html#chief")).toEqual([
      "https://host/board/index.html",
    ]);
    expect(browserBoardCandidates("~/dev/bot/.board")).toBeNull();
    expect(browserBoardCandidates("file:///tmp/data.json")).toBeNull();
  });
});

describe("rankBoardItems", () => {
  it("splits ready, in progress, not ready and later, ordering now before anytime, then reach and rank", () => {
    const data = board(
      desk("chief", [
        item("anytime-wide", { when: "anytime", reach: 3 }),
        item("now-rank1", { rank: 1 }),
        item("not-ready", { banner: "waiting on Zach" }),
        item("not-ready-later", { banner: "parked", when: "later" }),
        item("later", { when: "later" }),
        item("answered", { status: "working", when: "later", reach: 5 }),
      ]),
      desk("house", [
        item("now-rank0"),
        item("now-reach2", { reach: 2, rank: 4 }),
        item("anytime", { when: "anytime" }),
      ]),
    );
    const lists = rankBoardItems(data);
    expect(lists.ready.map((row) => row.item.id)).toEqual([
      "now-reach2",
      "now-rank0",
      "now-rank1",
      "anytime-wide",
      "anytime",
    ]);
    expect(lists.inProgress.map((row) => row.key)).toEqual(["chief/answered"]);
    expect(lists.notReady.map((row) => row.key)).toEqual(["chief/not-ready"]);
    expect(lists.later.map((row) => row.key)).toEqual(["chief/later", "chief/not-ready-later"]);
    // The sidebar's count is the rows listed as ready.
    expect(countReadyBoardItems(data)).toBe(lists.ready.length);
    expect(rankBoardItems(data, "house").ready.map((row) => row.item.id)).toEqual([
      "now-reach2",
      "now-rank0",
      "anytime",
    ]);
    expect(rankBoardItems(null)).toEqual({ ready: [], inProgress: [], notReady: [], later: [] });
  });

  it("counts ready items per desk so the chips add up to Needs me, keeping desks with none ready", () => {
    const data = board(
      desk("chief", [item("a"), item("b", { when: "later" })]),
      desk("eagle", [item("c"), item("d"), item("e", { banner: "blocked" })]),
      desk("mortie", [item("f", { banner: "blocked" })]),
      desk("house", []),
    );
    const counts = boardDeskCounts(data).map((entry) => [entry.desk.slug, entry.count]);
    expect(counts).toEqual([
      ["chief", 1],
      ["eagle", 2],
      ["mortie", 0],
    ]);
    const sum = boardDeskCounts(data).reduce((total, entry) => total + entry.count, 0);
    expect(sum).toBe(countReadyBoardItems(data));
    expect(sum).toBe(rankBoardItems(data).ready.length);
  });
});

describe("Board desks with their own domain order", () => {
  const web = { slug: "web", label: "Web app", color: "#2563eb" };
  const ops = { slug: "ops", label: "Ops", color: "#64748b" };
  const data = board(
    desk(
      "alpha",
      [item("a-web", { domain: "web", labels: ["review"] }), item("a-ops", { domain: "ops" })],
      {
        domains: [web, ops],
        labels: ["review"],
      },
    ),
    desk(
      "beta",
      [item("b-ops", { domain: "ops" }), item("b-web", { domain: "web", labels: ["review"] })],
      {
        domains: [ops, web],
        labels: ["review"],
      },
    ),
    desk("plain", [item("p-1"), item("p-2")]),
  );
  const counts = (saved: BoardTagFilter) =>
    boardDeskCounts(data, saved).map((entry) => [entry.desk.slug, entry.count]);

  it.each([
    [null, ["web", "ops"]],
    ["alpha", ["web", "ops"]],
    ["beta", ["ops", "web"]],
  ])("groups by domain in the shown desks' order (%s)", (shown, order) => {
    const view = boardItemView(data, shown, "domain", NO_TAG_FILTER);
    expect(view.itemGroups.map((group) => group.id).filter((id) => id !== "")).toEqual(order);
    expect(view.tagFacets.domains.map(({ domain }) => domain.slug)).toEqual(order);
  });

  it.each([
    ["no picks", NO_TAG_FILTER, [2, 2, 2]],
    ["a domain", { domains: ["web"], labels: [] }, [1, 1, 2]],
    ["a domain and a label", { domains: ["web"], labels: ["review"] }, [1, 1, 2]],
    ["a label", { domains: [], labels: ["review"] }, [1, 1, 2]],
    ["two domains", { domains: ["web", "ops"], labels: [] }, [2, 2, 2]],
  ])("counts what picking each bot would list, with %s", (_, saved, expected) => {
    expect(counts(saved)).toEqual([
      ["alpha", expected[0]],
      ["beta", expected[1]],
      ["plain", expected[2]],
    ]);
    for (const { desk: shown, count } of boardDeskCounts(data, saved)) {
      expect(boardItemView(data, shown.slug, "priority", saved).items.ready).toHaveLength(count);
    }
  });
});

describe("groupBoardItems", () => {
  const data = board(
    desk("chief", [
      item("chief-send", { type: "send", when: "anytime" }),
      item("chief-decide", { type: "decide", reach: 2 }),
    ]),
    desk("eagle", [item("eagle-do", { type: "do" }), item("eagle-send", { type: "send" })]),
  );
  const ready = rankBoardItems(data).ready;
  const shape = (grouping: BoardGrouping) =>
    groupBoardItems(ready, grouping, data).map((group) => [
      group.id,
      group.rows.map((row) => row.item.id),
    ]);

  it("groups by priority, now first", () => {
    expect(shape("priority")).toEqual([
      ["now", ["chief-decide", "eagle-do", "eagle-send"]],
      ["anytime", ["chief-send"]],
    ]);
  });

  it("groups by type as Send, Decide, Do", () => {
    expect(shape("type")).toEqual([
      ["send", ["eagle-send", "chief-send"]],
      ["decide", ["chief-decide"]],
      ["do", ["eagle-do"]],
    ]);
  });

  it("groups by bot in the board's desk order", () => {
    const groups = groupBoardItems(ready, "bot", data);
    expect(groups.map((group) => [group.id, group.desk?.name, group.rows.length])).toEqual([
      ["chief", "Chief", 2],
      ["eagle", "Eagle", 2],
    ]);
  });

  it("keeps one ranked list when flat, or when everything shares one group", () => {
    expect(shape("flat")).toEqual([[null, ready.map((row) => row.item.id)]]);
    const onlyNow = ready.filter((row) => row.item.when === "now");
    expect(groupBoardItems(onlyNow, "priority", data).map((group) => group.id)).toEqual([null]);
    expect(groupBoardItems([], "type", data)).toEqual([]);
  });
});

describe("Board domains and labels", () => {
  const web = { slug: "web", label: "Web app", color: "#2563eb" };
  const ops = { slug: "ops", label: "Ops", color: "#64748b" };
  const content = { slug: "content", label: "Site content", color: "#d97706" };
  const data = board(
    desk(
      "work",
      [
        item("deploy", { domain: "ops", labels: ["production"], reach: 3 }),
        item("hero", { domain: "web", labels: ["look", "review"], reach: 2 }),
        item("copy", { domain: "web", labels: ["review"], reach: 1 }),
        item("loose"),
        item("retro", { domain: "ops", labels: ["retro"], when: "later" }),
        item("stray", { domain: "billing", banner: "waiting on finance" }),
      ],
      { domains: [web, ops, content], labels: ["review", "production", "look", "unused"] },
    ),
  );
  const ids = (rows: ReadonlyArray<{ item: BoardItem }>) => rows.map((row) => row.item.id);

  it("offers chips only for tags items use, in the desk's order, counting ready items", () => {
    const facets = boardTagFacets(data);
    expect(facets.domains.map(({ domain, count }) => [domain.slug, count])).toEqual([
      ["web", 2],
      ["ops", 1],
      ["billing", 0],
    ]);
    expect(facets.domains.at(-1)?.domain).toEqual({
      slug: "billing",
      label: "billing",
      color: "#8b8b93",
    });
    expect(facets.labels.map(({ label, count }) => [label, count])).toEqual([
      ["review", 2],
      ["production", 1],
      ["look", 1],
      ["retro", 0],
    ]);
  });

  it("counts each chip row over the items the other row's picks leave", () => {
    const counts = (saved: { domains: string[]; labels: string[] }) => {
      const { tagFacets } = boardItemView(data, null, "priority", saved);
      return {
        domains: tagFacets.domains.map(({ domain, count }) => [domain.slug, count]),
        labels: tagFacets.labels.map(({ label, count }) => [label, count]),
      };
    };
    expect(counts({ domains: [], labels: ["review"] })).toEqual({
      domains: [
        ["web", 2],
        ["ops", 0],
        ["billing", 0],
      ],
      labels: [
        ["review", 2],
        ["production", 1],
        ["look", 1],
        ["retro", 0],
      ],
    });
    expect(counts({ domains: ["ops"], labels: [] })).toEqual({
      domains: [
        ["web", 2],
        ["ops", 1],
        ["billing", 0],
      ],
      labels: [
        ["review", 0],
        ["production", 1],
        ["look", 0],
        ["retro", 0],
      ],
    });
    // A stale pick neither narrows the counts nor drops a chip.
    expect(counts({ domains: ["gone"], labels: ["gone"] })).toEqual(
      counts({ domains: [], labels: [] }),
    );
  });

  it("filters every list: any picked domain, and any picked label on top", () => {
    const byDomain = rankBoardItems(data, null, { domains: ["ops", "billing"], labels: [] });
    expect(ids(byDomain.ready)).toEqual(["deploy"]);
    expect(ids(byDomain.notReady)).toEqual(["stray"]);
    expect(ids(byDomain.later)).toEqual(["retro"]);
    expect(
      ids(rankBoardItems(data, null, { domains: [], labels: ["look", "production"] }).ready),
    ).toEqual(["deploy", "hero"]);
    expect(
      ids(rankBoardItems(data, null, { domains: ["web"], labels: ["production"] }).ready),
    ).toEqual([]);
    expect(rankBoardItems(data, null, NO_TAG_FILTER)).toEqual(rankBoardItems(data));
  });

  it("drops saved picks the board no longer uses", () => {
    const view = (saved: { domains: string[]; labels: string[] }) =>
      boardItemView(data, null, "priority", saved).tagFilter;
    expect(view({ domains: ["web", "content"], labels: ["gone"] })).toEqual({
      domains: ["web"],
      labels: [],
    });
    expect(view({ domains: ["content"], labels: [] })).toBe(NO_TAG_FILTER);
  });

  it("groups by domain in the desk's order, with untagged items last", () => {
    const groups = groupBoardItems(rankBoardItems(data).ready, "domain", data);
    expect(groups.map((group) => [group.id, group.domain?.label, ids(group.rows)])).toEqual([
      ["web", "Web app", ["hero", "copy"]],
      ["ops", "Ops", ["deploy"]],
      ["", undefined, ["loose"]],
    ]);
  });

  it("leaves a board without domains as it was", () => {
    const old = board(desk("chief", [item("a"), item("b", { type: "send" })]), desk("eagle", []));
    const view = boardItemView(old, null, "domain", { domains: ["web"], labels: ["send"] });
    expect(view.tagFacets).toEqual({ domains: [], labels: [] });
    expect(view.tagFilter).toBe(NO_TAG_FILTER);
    expect(view.grouping).toBe("priority");
    expect(view.items).toEqual(rankBoardItems(old));
    expect(boardItemView(old, null, "type", NO_TAG_FILTER).grouping).toBe("type");
    expect(rankBoardItems(old, null, NO_TAG_FILTER)).toEqual(rankBoardItems(old));
  });
});

describe("Board item lookup", () => {
  const data = board(desk("chief", [item("a", { unblocks: ["b"] })]), desk("house", [item("b")]));

  it("round-trips item keys and finds items by key or id", () => {
    expect(boardItemKey("chief", "a")).toBe("chief/a");
    expect(parseBoardItemKey("chief/a/b")).toEqual({ deskSlug: "chief", itemId: "a/b" });
    expect(parseBoardItemKey("chief")).toBeNull();
    expect(parseBoardItemKey("/a")).toBeNull();
    expect(findBoardItem(data, "chief/a")?.item.id).toBe("a");
    expect(findBoardItem(data, "house/a")).toBeNull();
    expect(findBoardItemById(data, "b", "chief")?.key).toBe("house/b");
    expect(findBoardItemById(data, "missing", "chief")).toBeNull();
  });
});

describe("collectBoardToday", () => {
  it("merges every desk's Today events, newest first", () => {
    const data = board(
      desk("chief", [], {
        today: [
          { t: "2026-11-25T08:00:00-06:00", text: "early" },
          { t: "2026-11-25T11:00:00-06:00", text: "late" },
        ],
      }),
      desk("eagle-eye", [], { today: [{ t: "2026-11-25T09:30:00-06:00", text: "middle" }] }),
    );
    expect(collectBoardToday(data).map((row) => row.event.text)).toEqual([
      "late",
      "middle",
      "early",
    ]);
    expect(collectBoardToday(data, "eagle-eye").map((row) => row.desk.slug)).toEqual(["eagle-eye"]);
  });
});

describe("findDeskThreadRef", () => {
  const project = (
    id: string,
    title: string,
    workspaceRoot: string,
    overrides: Partial<BoardProjectInput> = {},
  ): BoardProjectInput => ({
    environmentId: ENV,
    id: ProjectId.make(id),
    title,
    workspaceRoot,
    archivedAt: null,
    ...overrides,
  });

  const chiefProject = project("p-chief", "Chief", "/home/josh/bots/chief");
  const homelabProject = project("p-homelab", "Homelab & Media", "/home/josh/bots/homelab/");
  const eagleProject = project("p-eagle", "Eagle Eye", "/srv/elsewhere/eer", {
    environmentId: OTHER_ENV,
  });
  const projects = [chiefProject, homelabProject, eagleProject];

  it("matches a desk by its folder, its slug as folder name, or its name as title", () => {
    const arlo = desk("homelab", [], { name: "Arlo" });
    expect(matchDeskProjects(arlo, projects)).toEqual([homelabProject]);
    const eagle = desk("eagle-eye", [], { name: "Eagle Eye" });
    expect(matchDeskProjects(eagle, projects)).toEqual([eagleProject]);
    const chief = desk("chief", [item("x", { path: "/home/josh/bots/chief/open/x.md" })], {
      name: "Chief",
    });
    const decoy = project("p-decoy", "Chief", "/Users/me/chief");
    expect(matchDeskProjects(chief, [decoy, chiefProject])).toEqual([chiefProject]);
    expect(matchDeskProjects(desk("nobody", []), projects)).toEqual([]);
    expect(
      matchDeskProjects(desk("chief", []), [
        project("p-old", "Chief", "/x/chief", { archivedAt: "2026-11-01T00:00:00.000Z" }),
      ]),
    ).toEqual([]);
  });

  it("returns the pinned thread, else the newest listed thread, in the desk's projects", () => {
    const chief = desk("chief", [], { name: "Chief" });
    const inChief = (id: string, overrides: Partial<BoardThreadInput> = {}) =>
      thread(id, { projectId: chiefProject.id, ...overrides });
    const parent = ThreadId.make("main");
    const threads = [
      inChief("old", { updatedAt: "2026-11-20T08:00:00.000Z" }),
      inChief("new", { updatedAt: "2026-11-25T08:00:00.000Z" }),
      inChief("archived", {
        updatedAt: "2026-11-26T08:00:00.000Z",
        archivedAt: "2026-11-26T08:00:00.000Z",
      }),
      inChief("subagent", {
        updatedAt: "2026-11-27T08:00:00.000Z",
        lineage: { parentThreadId: parent, relationshipToParent: "subagent", rootThreadId: parent },
      }),
      thread("other-project", {
        projectId: homelabProject.id,
        updatedAt: "2026-11-28T08:00:00.000Z",
      }),
    ];
    expect(findDeskThreadRef(chief, projects, threads)).toEqual({
      environmentId: ENV,
      threadId: "new",
    });
    const pinned = [
      ...threads,
      inChief("pinned-old", {
        pinnedAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      }),
      inChief("pinned-new", {
        pinnedAt: "2026-11-02T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      }),
    ];
    expect(findDeskThreadRef(chief, projects, pinned)?.threadId).toBe("pinned-new");
    expect(findDeskThreadRef(desk("nobody", []), projects, threads)).toBeNull();
  });

  it("opens an item's files in its own thread when listed, else in its desk's", () => {
    const chief = desk("chief", [], { name: "Chief" });
    const deskThread = thread("desk", { projectId: chiefProject.id });
    const owner = thread("owner", { environmentId: OTHER_ENV, projectId: eagleProject.id });
    const threads = [deskThread, owner];
    const row = (link: string | null) => ({ item: { thread: link }, desk: chief });
    expect(boardItemThreadRef(row("t3-thread://v2/env-2/owner"), projects, threads)).toEqual({
      environmentId: OTHER_ENV,
      threadId: "owner",
    });
    expect(boardItemThreadRef(row("t3-thread://v2/env-2/gone"), projects, threads)).toEqual({
      environmentId: ENV,
      threadId: "desk",
    });
    expect(boardItemThreadRef(row(null), projects, threads)?.threadId).toBe("desk");
  });
});

describe("Board thread links", () => {
  it("parses t3-thread v2 and t3code thread links", () => {
    expect(parseBoardThreadHref("t3-thread://v2/env-1/mcp:launch:abc")).toEqual({
      environmentId: "env-1",
      threadId: "mcp:launch:abc",
    });
    expect(parseBoardThreadHref("t3code://threads/env-1/thread%201")).toEqual({
      environmentId: "env-1",
      threadId: "thread 1",
    });
    expect(parseBoardThreadHref("t3-thread://v1/thread-only")).toBeNull();
    expect(parseBoardThreadHref("t3code://threads/env-1")).toBeNull();
    expect(parseBoardThreadHref("t3code://pair?x=1")).toBeNull();
    expect(parseBoardThreadHref("https://example.com")).toBeNull();
  });

  it("rewrites t3code thread links in Markdown so T3 renders them as thread links", () => {
    expect(
      rewriteBoardThreadLinks(
        "See [the lane](t3code://threads/env-1/abc) and [docs](https://example.com).",
      ),
    ).toBe("See [the lane](t3-thread://v2/env-1/abc) and [docs](https://example.com).");
  });
});

describe("plainBoardText", () => {
  it("drops link targets, code ticks and bold markers from a headline", () => {
    expect(plainBoardText("Approve [EAG-487](https://x/EAG-487) and `cliproxy` **tonight**")).toBe(
      "Approve EAG-487 and cliproxy tonight",
    );
  });
});

describe("board links", () => {
  it("round-trips an item through the link bots write and the composer's chip", () => {
    const link = formatBoardItemLink(
      "chief",
      item("EAG-81 (v2)", { ask: "Pick a **launch** [date]" }),
    );
    expect(link).toBe("[Pick a launch date](t3-board://chief/EAG-81%20%28v2%29)");
    const text = `Next: ${link} and ![img](t3-board://chief/x)`;
    const [token, ...rest] = collectBoardLinkTokens(text);
    expect(rest).toEqual([]);
    expect(text.slice(token!.start, token!.end)).toBe(link);
    expect(parseBoardLinkSource(token!.source)).toEqual({
      deskSlug: "chief",
      itemId: "EAG-81 (v2)",
      label: "Pick a launch date",
    });
    expect(parseBoardLinkHref("t3-board://chief")).toBeNull();
    expect(parseBoardLinkHref("t3-board://chief/a/b")).toBeNull();
  });

  it("lists a desk's open items for `$`, best match first, leaving out items in progress", () => {
    const data = board(
      desk("chief", [
        item("pricingPage", { ask: "Approve the launchClip pricing page" }),
        item("launchClip", { ask: "Pick a launch date" }),
        item("launchClips2026", { ask: "Sign off", status: "working" }),
      ]),
      desk("ops", [item("launchClipOps")]),
    );
    const ids = (query: string) =>
      matchComposerBoardItems({ data, deskSlug: "chief", query }).map((entry) => entry.label);
    expect(ids("launchclip")).toEqual(["launchClip", "pricingPage"]);
  });
});

it("keeps shared gates, cycles and identical ids on separate desks distinct", () => {
  const data = board(
    desk("one", [
      item("a", { unblocks: ["b", "b"] }),
      item("c", { unblocks: ["b"] }),
      item("b", { unblocks: ["d"] }),
      item("d", { unblocks: ["b"] }),
    ]),
    desk("two", [item("a")]),
  );
  const graph = boardGraph(data, null);
  const focus = graph.get("one/a");
  if (!focus) throw new Error("Missing node");
  expect(boardPath(graph, focus, Infinity).map((level) => level.map((node) => node.id))).toEqual([
    ["a", "c"],
    ["b"],
    ["d"],
  ]);
  expect(milestoneClusters(graph, []).other).toEqual([...graph.values()]);
});

it.each([4, 21, 30, 111])("keeps 137 tasks distinct with %i direct prerequisites", (degree) => {
  const tasks = Array.from({ length: 136 }, (_, index) =>
    item(String(index + 1), {
      unblocks: index >= 111 ? [] : [index < degree ? "release" : String(index)],
    }),
  );
  const graph = projectGraph(board(desk("team", tasks)), null, []);
  const goals = milestones(graph, NO_TAG_FILTER);
  const goal = goals[0];
  if (!goal) throw new Error("Missing release");
  const { clusters, other } = milestoneClusters(graph, goals);
  expect(clusters).toHaveLength(1);
  expect(clusters[0]?.steps).toHaveLength(111);
  expect(other).toHaveLength(25);
  const { points, edges, critical } = arrangeGoal(graph, goal);
  expect(edges).toHaveLength(111);
  expect(new Set(points.map(({ x, y }) => `${x}/${y}`)).size).toBe(112);
  expect(critical.size).toBe(113 - degree);
  expect(points.filter(({ node }) => critical.has(node.key)).every(({ y }) => y === 0)).toBe(true);
});
it("respects explicit item ownership when filtering a shared Board by environment", () => {
  const data = board(
    desk("one", [item("local"), item("elsewhere", { thread: "t3-thread://v2/other/thread-a" })]),
  );
  expect(
    boardForEnvironment(data, "host", [], "host")?.desks[0]?.items.map((row) => row.id),
  ).toEqual(["local"]);
  expect(
    boardForEnvironment(data, "other", [], "host")?.desks[0]?.items.map((row) => row.id),
  ).toEqual(["elsewhere"]);
});

it("compares only complete runs on the same set and uses total readings from stored scores", () => {
  const row = {
    id: "a",
    createdAt: "2026-12-09T16:00:00Z",
    benchmarkVersion: "v1",
    tier: "screen",
    stateDigest: "state-a",
    config: { model: "test", promptVersion: "one" },
    codeVersion: "commit",
    short: 0,
    readings: 189,
    trapCatchRate: 0.9,
    failedReadings: 0,
  };
  const records = [
    row,
    {
      ...row,
      id: "b",
      readings: 3,
      score: { metrics: { readings: 189, trapCatchRate: 0.95, failedReadings: 0 }, short: [] },
    },
    { ...row, id: "c", stateDigest: "state-b" },
    { ...row, id: "d", short: 1 },
    { ...row, id: "e", tier: "consistency" },
    { ...row, id: "f", failedReadings: 1 },
    row,
  ];
  const groups = comparisonSets(
    readBenchmarkText(records.map((record) => JSON.stringify(record)).join("\n")),
  );
  expect([...groups.values()].map((group) => group.map((result) => result.id))).toEqual([
    ["a", "b"],
    ["c"],
  ]);
});

it("separates personal and shared handoffs from external waits", () => {
  const owner = (who: string) =>
    waitingOwner({
      id: "one",
      section: "Waiting on others",
      cols: ["Who"],
      cells: [who],
      blockedBy: [],
      unblocks: [],
      url: null,
    });
  expect(owner("You").group).toBe("you");
  expect(owner("Josh").group).toBe("you");
  expect(owner("Josh, Zach")).toEqual({ group: "shared", others: "Zach" });
  expect(owner("Joshua").group).toBe("others");
});

it("traces only the upstream work for a milestone, even with repeat IDs and cycles", () => {
  const data = board(
    desk("one", [
      item("a", { domain: "web", unblocks: ["b", "another"] }),
      item("b", { unblocks: ["a", "demo"] }),
      item("c", { unblocks: ["demo"] }),
    ]),
    desk("two", [item("b"), item("c")]),
  );
  const local = {
    id: "milestone:pilot",
    title: "Pilot",
    due: "2027-02-01",
    desk: "two",
    requires: ["b", "c"],
  };
  const all = projectGraph(data, null, [local]);
  const demo = all.get("one/demo");
  const pilot = all.get("two/milestone:pilot");
  if (!demo || !pilot) throw new Error("Missing milestones");
  expect(demo.goal?.source).toBe("linked");
  expect([...goalPath(all, pilot).keys()]).toEqual([pilot.key, "two/b", "two/c"]);
  const web = { domains: ["web"], labels: [] };
  expect(milestones(all, web).map((n) => n.key)).toEqual([demo.key]);
  const filtered = visibleBoardGraph(all, web);
  expect([...filtered.keys()]).toEqual(["one/a"]);
  expect(filtered.get("one/a")?.after.size).toBe(0);
  const path = visibleBoardGraph(all, web, demo);
  expect(new Set(path.keys())).toEqual(new Set(["one/a", "one/b", "one/c", demo.key]));
  const route = arrangeGoal(path, demo);
  expect(route.cyclic).toBe(true);
  expect(route.critical.size).toBe(0);
  expect(
    milestoneClusters(all, [demo], filtered).clusters[0]?.steps.map((node) => node.id),
  ).toEqual(["a"]);
  expect(route.points).toHaveLength(4);
  expect(route.edges).toHaveLength(4);
  expect(route.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  expect(projectGraph(data, "one", [local]).has(pilot.key)).toBe(false);
  expect(projectGraph(data, null, []).has(pilot.key)).toBe(false);
});

it("positions prerequisites before each milestone along the longest path", () => {
  const data = board(
    desk("work", [
      item("first", { unblocks: ["middle", "final"] }),
      item("middle", { unblocks: ["final"] }),
    ]),
  );
  const graph = projectGraph(data, null, [
    { id: "milestone:release", title: "Release", due: "", desk: "work", requires: ["final"] },
  ]);
  const goal = graph.get("work/milestone:release");
  if (!goal) throw new Error("Missing goal");
  const { edges, critical } = arrangeGoal(visibleBoardGraph(graph, NO_TAG_FILTER, goal), goal);
  expect([...critical]).toEqual(["work/first", "work/middle", "work/final", goal.key]);
  expect(edges.filter((edge) => edge.critical)).toHaveLength(3);
  expect(edges).toHaveLength(4);
  for (const { from, to } of edges) expect(from.x).toBeLessThan(to.x);
});

it("keeps supporting work separate from requirements across desk exports, exclusions and refreshes", () => {
  const data = parseBoardPayload({
    desks: [
      {
        slug: "office",
        items: [
          { id: "design", ask: "Checkout design", unblocks: ["ship"] },
          { id: "signup", ask: "Onboarding" },
          { id: "coupon", ask: "Discount checkout", domain: "retail", unblocks: ["cart"] },
          { id: "cart", ask: "Checkout with a voucher", domain: "retail" },
          { id: "later", ask: "Revisit checkout after the launch", domain: "retail" },
          { id: "tax", ask: "Checkout tax", domain: "retail" },
          { id: "other", ask: "Wholesale checkout", domain: "wholesale" },
        ],
        milestones: [
          {
            id: "ship",
            section: "🟩 Milestones",
            domain: "retail",
            cols: ["id", "what", "scope", "includes", "excludes", "due"],
            cells: ["ship", "Launch", "Checkout", "signup", "tax", "2027-02-11"],
          },
        ],
        rows: [],
      },
      { slug: "home", items: [{ id: "cart", ask: "Checkout" }] },
    ],
  });
  const index = workIndex(
    boardGraph(data, null),
    (text) => new Float32Array([/checkout/i.test(text) ? 1 : 0]),
  );
  const graph = projectGraph(data, null, [], index);
  const target = graph.get("office/ship");
  if (!target?.goal) throw new Error("Missing exported milestone");
  expect(target.goal.due).toBe("2027-02-11");
  expect(target.goal.support.get("office/signup")?.source).toBe("bot");
  expect(target.goal.support.get("office/cart")?.source).toBe("match");
  const route = arrangeGoal(graph, target);
  expect([...route.critical]).toEqual(["office/design", target.key]);
  expect(route.supporting.map((node) => node.id)).toEqual(["signup", "cart", "coupon"]);
  expect([...target.before]).toEqual(["office/design", "office/signup", "office/cart"]);
  expect([...goalPath(graph, target).keys()]).toEqual([
    target.key,
    "office/design",
    "office/signup",
    "office/cart",
    "office/coupon",
  ]);
  expect(JSON.parse(milestoneBrief(graph, target))).toMatchObject({
    required: ["design"],
    includes: ["signup"],
    excludes: ["tax"],
    suggestionsForReview: [{ id: "cart", topic: "Checkout" }],
  });
  const local = {
    desk: "office",
    id: "ship",
    title: "Launch",
    due: "",
    requires: [],
    excluded: ["cart", "coupon"],
  };
  const refresh = projectGraph(data, null, [local], index);
  expect([...(refresh.get(target.key)?.before ?? [])]).toEqual(["office/design", "office/signup"]);
  const manual = projectGraph(data, null, [{ ...local, auto: false, requires: ["cart"] }], index);
  expect(manual.get(target.key)?.before.has("office/cart")).toBe(true);
  expect(manual.get(target.key)?.goal?.support.has("office/cart")).toBe(false);
});

describe("boardForSpace", () => {
  const project = (id: string, title: string, workspaceRoot: string): BoardProjectInput => ({
    environmentId: ENV,
    id: ProjectId.make(id),
    title,
    workspaceRoot,
    archivedAt: null,
  });
  const drommy = project("p-drommy", "Drommy", "/home/josh/bots/personal");
  const eagle = project("p-eagle", "Eagle Eye", "/home/josh/bots/eagle-eye");
  const projects = [drommy, eagle];
  const data = {
    built: "2026-12-14T20:00:00-06:00",
    desks: [
      desk("personal", [item("a", { path: "/home/josh/bots/personal/open/a.md" })]),
      desk("eagle-eye", [item("b", { path: "/home/josh/bots/eagle-eye/open/b.md" })], {
        name: "Eagle Eye",
      }),
      desk("orphan", []),
    ],
  };
  const keys = (...list: BoardProjectInput[]) =>
    new Set(list.map((entry) => `${entry.environmentId}:${entry.id}`));

  it("keeps the desks whose projects are in the Space", () => {
    const shown = boardForSpace(data, projects, { projectKeys: keys(eagle), isDefault: false });
    expect(shown?.desks.map((entry) => entry.slug)).toEqual(["eagle-eye"]);
  });

  it("leaves a desk with no loaded project in the default Space", () => {
    const shown = boardForSpace(data, projects, { projectKeys: keys(drommy), isDefault: true });
    expect(shown?.desks.map((entry) => entry.slug)).toEqual(["personal", "orphan"]);
  });

  it("returns the data untouched without a Space", () => {
    expect(boardForSpace(data, projects, null)).toBe(data);
    expect(boardForSpace(null, projects, { projectKeys: keys(eagle), isDefault: false })).toBe(
      null,
    );
  });
});
