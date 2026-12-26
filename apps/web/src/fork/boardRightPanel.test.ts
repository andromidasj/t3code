import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useClosedViewStore } from "~/closedViewStore";
import { reopenClosedView } from "~/reopenClosedView";
import {
  migratePersistedRightPanelState,
  selectActiveRightPanel,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";

import {
  deskLineageThreads,
  findThreadDesk,
  resolveBoardTabDesk,
  type BoardLineageThread,
  type BoardProjectInput,
} from "./board.logic";
import type { BoardData, BoardDesk } from "./boardData";
import { openInboxFile } from "./InboxFileTab";

const ENV = EnvironmentId.make("bots");
const DEV = EnvironmentId.make("dev");
const ref = scopeThreadRef(ENV, ThreadId.make("chief-main"));
const panel = (target = ref) =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, target);

beforeEach(() => {
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
});

describe("Board right panel tab", () => {
  it("opens, focuses and toggles one Board tab, keeping its item and scope", () => {
    const store = useRightPanelStore.getState();
    store.open(ref, "files");
    store.openBoard(ref);
    expect(panel().surfaces.map((surface) => surface.id)).toEqual(["files", "board"]);
    expect(panel().activeSurfaceId).toBe("board");

    store.updateBoardSurface(ref, { itemKey: "chief/renewDomain" });
    store.activateSurface(ref, "files");
    // Reopening without options keeps the drilled-in item.
    store.openBoard(ref);
    expect(panel().surfaces[1]).toEqual({
      id: "board",
      kind: "board",
      itemKey: "chief/renewDomain",
    });

    store.openBoard(ref, { scope: "all" });
    expect(panel().surfaces[1]).toMatchObject({ itemKey: "chief/renewDomain", scope: "all" });
    store.updateBoardSurface(ref, { itemKey: null });
    expect(panel().surfaces[1]).toEqual({
      id: "board",
      kind: "board",
      itemKey: null,
      scope: "all",
    });

    store.toggleBoard(ref);
    expect(panel().isOpen).toBe(false);
    store.toggleBoard(ref);
    const byThreadKey = useRightPanelStore.getState().byThreadKey;
    expect(selectActiveRightPanel(byThreadKey, ref)).toBe("board");
    expect(panel().surfaces.map((surface) => surface.id)).toEqual(["files", "board"]);
  });

  it("toggles to the Board from another tab instead of closing the panel", () => {
    const store = useRightPanelStore.getState();
    store.open(ref, "diff");
    store.toggleBoard(ref);
    expect(panel().isOpen).toBe(true);
    expect(panel().activeSurfaceId).toBe("board");
  });

  it("ignores Board updates while no Board tab is open", () => {
    useRightPanelStore.getState().updateBoardSurface(ref, { itemKey: "chief/x" });
    expect(panel().surfaces).toEqual([]);
  });

  it("restores a saved Board tab and drops fields it does not know", () => {
    const migrated = migratePersistedRightPanelState({
      byThreadKey: {
        "bots:chief-main": {
          isOpen: true,
          activeSurfaceId: "board",
          surfaces: [{ id: "board", kind: "board", itemKey: "chief/x", scope: 3, extra: true }],
        },
      },
    });
    expect(migrated.byThreadKey["bots:chief-main"]?.surfaces).toEqual([
      { id: "board", kind: "board", itemKey: "chief/x" },
    ]);
  });

  it("reopens a closed Board tab on the item it showed", async () => {
    const store = useRightPanelStore.getState();
    store.openBoard(ref, { itemKey: "chief/x", scope: "all" });
    store.closeSurface(ref, "board");
    expect(panel().surfaces).toEqual([]);
    const [entry] = useClosedViewStore.getState().entries;
    expect(entry).toBeDefined();
    await reopenClosedView(entry!, {
      workspaceAvailable: true,
      openPreview: () => {
        throw new Error("A Board tab must not create a browser session");
      },
    });
    expect(panel().surfaces).toEqual([
      { id: "board", kind: "board", itemKey: "chief/x", scope: "all" },
    ]);
  });
});

describe("an ask's file tabs", () => {
  /** A reload: the saved panel read back, through the storage migration when `migrate`. */
  async function reload(migrate: boolean) {
    const { storage, name, version } = useRightPanelStore.persist.getOptions();
    const persisted = await storage!.getItem(name!);
    useRightPanelStore.setState(useRightPanelStore.getInitialState());
    await storage!.setItem(name!, migrate ? { ...persisted!, version: version! - 1 } : persisted!);
    await useRightPanelStore.persist.rehydrate();
  }

  it("reads each file on its desk's machine, after a reload too, and one machine's file apart from another's", async () => {
    // The Inbox page's panel lives on the primary (dev); the desk is on bots.
    const host = scopeThreadRef(DEV, ThreadId.make("board-links"));
    const base = "/home/me/desks/eng/open";
    openInboxFile(host, ENV, base, "/home/me/.agent-runs/eng/REPORT.md", undefined);
    openInboxFile(host, ENV, base, "notes/plan.md", 3);
    openInboxFile(host, DEV, base, "notes/plan.md", undefined);
    const owned = () =>
      panel(host).surfaces.map((surface) =>
        surface.kind === "file" ? [surface.id, surface.relativePath, surface.owner] : null,
      );
    const expected = [
      [
        "file:bots:/home/me/.agent-runs/eng/REPORT.md",
        "/home/me/.agent-runs/eng/REPORT.md",
        { environmentId: ENV, root: "/home/me/.agent-runs/eng" },
      ],
      [
        "file:bots:/home/me/desks/eng/open/notes/plan.md",
        "/home/me/desks/eng/open/notes/plan.md",
        { environmentId: ENV, root: "/home/me/desks/eng" },
      ],
      [
        "file:dev:/home/me/desks/eng/open/notes/plan.md",
        "/home/me/desks/eng/open/notes/plan.md",
        { environmentId: DEV, root: "/home/me/desks/eng" },
      ],
    ];
    expect(owned()).toEqual(expected);
    await reload(false);
    expect(owned()).toEqual(expected);
    await reload(true);
    expect(owned()).toEqual(expected);
  });
});

const desk = (slug: string, name: string): BoardDesk => ({
  slug,
  name,
  items: [],
  done: [],
  rows: [],
  today: [],
  errors: [],
  domains: [],
  labels: [],
  thread: null,
});
const project = (
  environmentId: EnvironmentId,
  id: string,
  title: string,
  workspaceRoot: string,
): BoardProjectInput => ({
  environmentId,
  id: ProjectId.make(id),
  title,
  workspaceRoot,
  archivedAt: null,
});

function lineageThread(
  environmentId: EnvironmentId,
  id: string,
  projectId: string,
  delegatedFrom?: { environmentId: EnvironmentId; threadId: string },
): BoardLineageThread {
  const threadId = ThreadId.make(id);
  return {
    environmentId,
    id: threadId,
    projectId: ProjectId.make(projectId),
    title: id,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    delegatedFrom:
      delegatedFrom === undefined
        ? null
        : {
            environmentId: delegatedFrom.environmentId,
            threadId: ThreadId.make(delegatedFrom.threadId),
            title: "parent",
          },
    archivedAt: null,
    deletedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    hasActionableProposedPlan: false,
    runtime: null,
    updatedAt: "2026-11-20T10:00:00.000Z",
    pinnedAt: null,
  };
}

describe("findThreadDesk", () => {
  const data: BoardData = {
    built: "2026-11-28T08:00:00.000Z",
    desks: [desk("chief", "Chief"), desk("finance", "Penny"), desk("eagle-eye", "Eagle Eye")],
  };
  const projects = [
    project(ENV, "p-chief", "Chief", "/home/me/bots/chief"),
    project(ENV, "p-finance", "Finance", "/home/me/bots/finance"),
    project(ENV, "p-eagle", "Eagle Eye", "/home/me/bots/eer-desk"),
    project(DEV, "p-repo", "eagle-eye-review", "/home/me/repos/eagle-eye-review"),
    project(ENV, "p-other", "Side project", "/home/me/src/side"),
  ];
  const threads = [
    lineageThread(ENV, "chief-main", "p-chief"),
    lineageThread(ENV, "penny-close", "p-finance"),
    lineageThread(ENV, "eagle-main", "p-eagle"),
    lineageThread(DEV, "eer-lane", "p-repo", { environmentId: ENV, threadId: "eagle-main" }),
    lineageThread(ENV, "side", "p-other"),
  ];
  const deskOf = (environmentId: EnvironmentId, id: string, board: BoardData | null = data) =>
    findThreadDesk(board, projects, threads, scopeThreadRef(environmentId, ThreadId.make(id)))
      ?.slug ?? null;

  it("matches a thread's own project to its desk by folder or title", () => {
    expect(deskOf(ENV, "chief-main")).toBe("chief");
    expect(deskOf(ENV, "penny-close")).toBe("finance");
    expect(deskOf(ENV, "eagle-main")).toBe("eagle-eye");
  });

  it("follows a delegated lane on another environment to the bot that started it", () => {
    expect(deskOf(DEV, "eer-lane")).toBe("eagle-eye");
    expect(
      deskLineageThreads(data.desks[2]!, projects, threads).map((thread) => thread.id),
    ).toEqual(["eagle-main", "eer-lane"]);
  });

  it("has no desk for other projects, unknown threads or a missing board", () => {
    expect(deskOf(ENV, "side")).toBeNull();
    expect(deskOf(ENV, "nobody")).toBeNull();
    expect(deskOf(ENV, "chief-main", null)).toBeNull();
  });
});

describe("resolveBoardTabDesk", () => {
  it("follows the thread's desk until a scope is chosen", () => {
    expect(resolveBoardTabDesk(undefined, "chief", ["chief", "finance"])).toBe("chief");
    expect(resolveBoardTabDesk(null, null, ["chief"])).toBeNull();
    expect(resolveBoardTabDesk("all", "chief", ["chief"])).toBeNull();
    expect(resolveBoardTabDesk("finance", "chief", ["chief", "finance"])).toBe("finance");
  });

  it("shows every desk for a chosen desk the board dropped, but not while it loads", () => {
    expect(resolveBoardTabDesk("gone", "chief", ["chief"])).toBeNull();
    expect(resolveBoardTabDesk("finance", "chief", null)).toBe("finance");
  });
});
