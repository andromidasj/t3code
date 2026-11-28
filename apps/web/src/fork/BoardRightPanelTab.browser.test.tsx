import appCss from "../index.css?inline";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { makeThreadFixture } from "~/test-fixtures";
import type { Project } from "~/types";

import { act, render } from "../../test/render";
import { BoardRightPanelTab } from "./BoardRightPanelTab";
import { DEFAULT_FORK_SETTINGS, updateForkSettings } from "./forkSettings";

vi.mock("../state/entities", { spy: true });

const bots = EnvironmentId.make("bots");

function project(id: string, title: string, folder: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: bots,
    title,
    workspaceRoot: `/bots/${folder}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
    projectIcon: { kind: "monogram", text: title.slice(0, 1), color: "blue" },
  };
}

const eagle = project("eagle", "Eagle Eye", "eagle-eye");
const finance = project("finance", "Finance", "finance");
const side = project("side", "Side project", "side");
const shell = (id: string, owner: Project) => ({
  ...makeThreadFixture({
    environmentId: bots,
    id: ThreadId.make(id),
    projectId: owner.id,
    title: id,
  }),
  delegatedFrom: null,
});
const eagleMain = shell("Eagle main", eagle);
const pennyMain = shell("Penny main", finance);
const sideThread = shell("Side thread", side);
const refOf = (entry: { readonly id: ThreadId }) => scopeThreadRef(bots, entry.id);

const item = (id: string, ask: string, extra: object = {}) => ({
  id,
  type: "decide",
  ask,
  when: "now",
  body: `Details for ${id}.`,
  ...extra,
});
const desk = (name: string, slug: string, items: ReadonlyArray<object>) => ({
  name,
  slug,
  items,
  rows: [],
  today: [],
  errors: [],
});
const BOARD = {
  built: "2026-11-28T08:00:00-06:00",
  desks: [
    desk("Eagle Eye", "eagle-eye", [
      item("reviewPr", "Review the PR?", { unblocks: ["shipFix"] }),
      item("shipFix", "Ship the fix?"),
    ]),
    desk("Penny", "finance", [item("closeMonth", "Close the month?")]),
  ],
};

function BoardTabHarness(props: { threadRef: ScopedThreadRef }) {
  const surface = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, props.threadRef).surfaces.find(
      (entry) => entry.kind === "board",
    ),
  );
  return (
    <div style={{ width: 420, height: 760, display: "flex", flexDirection: "column" }}>
      {surface?.kind === "board" ? (
        <BoardRightPanelTab threadRef={props.threadRef} surface={surface} />
      ) : null}
    </div>
  );
}

async function setup(stack: DisposableStack) {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const environmentFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input) === "https://board.test/data.json"
      ? new Response(JSON.stringify(BOARD), { headers: { "content-type": "application/json" } })
      : environmentFetch(input, init);
  stack.defer(() => void (globalThis.fetch = environmentFetch));
  updateForkSettings({ boardUrl: "https://board.test/data.json" });
  stack.defer(() => updateForkSettings({ boardUrl: DEFAULT_FORK_SETTINGS.boardUrl }));
  stack.defer(() => localStorage.removeItem("t3code:fork:board-tab-view"));
  vi.mocked(useProjects).mockReturnValue([eagle, finance, side]);
  vi.mocked(useVisibleThreadShells).mockReturnValue([eagleMain, pennyMain, sideThread]);
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
}

const boardSurface = (ref: ScopedThreadRef) =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).surfaces.find(
    (entry) => entry.kind === "board",
  );
const text = () => document.body.textContent ?? "";

describe("Board tab beside a thread", () => {
  it("shows the thread's bot, switches to every bot, drills into an item and hands it to its bot", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const ref = refOf(eagleMain);
    useRightPanelStore.getState().openBoard(ref);
    await using screen = await render(<BoardTabHarness threadRef={ref} />);
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

    // Eagle Eye's thread opens on Eagle Eye's items only.
    await expect.element(page.getByRole("button", { name: /Review the PR\?/ })).toBeVisible();
    const scope = page.getByRole("group", { name: "Board scope" });
    await expect
      .element(scope.getByRole("button", { name: "Eagle Eye" }))
      .toHaveAttribute("aria-pressed", "true");
    expect(text()).not.toContain("Close the month?");

    await scope.getByRole("button", { name: "All" }).click();
    await expect.element(page.getByRole("button", { name: /Close the month\?/ })).toBeVisible();
    expect(boardSurface(ref)).toMatchObject({ scope: "all" });

    // Another bot's item offers to open beside that bot's thread, on the same item.
    await page.getByRole("button", { name: /Close the month\?/ }).click();
    await expect.element(page.getByText("Details for closeMonth.")).toBeVisible();
    expect(boardSurface(ref)).toMatchObject({ itemKey: "finance/closeMonth" });
    await page.getByRole("button", { name: "Open in Penny" }).click();
    expect(navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        to: "/$environmentId/$threadId",
        params: { environmentId: bots, threadId: pennyMain.id },
      }),
    );
    const pennyPanel = selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      refOf(pennyMain),
    );
    expect(pennyPanel.isOpen).toBe(true);
    expect(pennyPanel.activeSurfaceId).toBe("board");
    expect(boardSurface(refOf(pennyMain))).toMatchObject({ itemKey: "finance/closeMonth" });

    await page.getByRole("button", { name: "Board", exact: true }).click();
    await expect.element(page.getByRole("button", { name: /Close the month\?/ })).toBeVisible();
    expect(boardSurface(ref)).toMatchObject({ itemKey: null });

    // Back on the thread's own bot, its items need no hand-off.
    await scope.getByRole("button", { name: "Eagle Eye" }).click();
    await page.getByRole("button", { name: /Review the PR\?/ }).click();
    await expect.element(page.getByText("Details for reviewPr.")).toBeVisible();
    expect(page.getByRole("button", { name: /^Open in/ }).elements()).toHaveLength(0);

    // Unblocks chips move within the tab.
    await page.getByRole("button", { name: "shipFix" }).click();
    await expect.element(page.getByText("Details for shipFix.")).toBeVisible();

    // A pull request opened from the item sits beside the Board tab, which keeps its item.
    await act(() =>
      useRightPanelStore.getState().openPullRequest(ref, {
        projectId: eagle.id,
        repository: "acme/app",
        number: 42,
      }),
    );
    const panel = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
    expect(panel.surfaces.map((entry) => entry.kind)).toEqual(["board", "pull-request"]);
    expect(boardSurface(ref)).toMatchObject({ itemKey: "eagle-eye/shipFix" });

    await act(() =>
      useRightPanelStore.getState().updateBoardSurface(ref, { itemKey: "eagle-eye/closed" }),
    );
    await expect.element(page.getByText("This item is no longer on the board.")).toBeVisible();
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await expect.element(page.getByRole("button", { name: /Review the PR\?/ })).toBeVisible();

    await page.getByRole("button", { name: "Open full Board" }).click();
    expect(navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: "/board", search: { boardDesk: "eagle-eye" } }),
    );
  });

  it("shows every bot beside a thread with no desk, with a bot picker", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    const ref = refOf(sideThread);
    useRightPanelStore.getState().openBoard(ref);
    await using _screen = await render(<BoardTabHarness threadRef={ref} />);

    await expect.element(page.getByRole("button", { name: /Close the month\?/ })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /Review the PR\?/ })).toBeVisible();
    expect(page.getByRole("group", { name: "Board scope" }).elements()).toHaveLength(0);

    await page.getByRole("button", { name: /^Bot:/ }).click();
    await page.getByRole("menuitemradio", { name: "Penny" }).click();
    await vi.waitFor(() => expect(text()).not.toContain("Review the PR?"));
    expect(boardSurface(ref)).toMatchObject({ scope: "finance" });
  });
});
