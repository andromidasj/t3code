import appCss from "../index.css?inline";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { makeThreadFixture } from "~/test-fixtures";
import type { Project } from "~/types";

import { act, render } from "../../test/render";
import { BoardRightPanelTab } from "./BoardRightPanelTab";
import { parseBoardPayload, useBoardData } from "./boardData";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- predates this rule; replace with a fake-driver scenario when this suite is next reworked
vi.mock("../state/entities", { spy: true });
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the Board comes from connected environments, which this harness has none of
vi.mock("./boardData", { spy: true });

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

async function setup(stack: DisposableStack, board: object = BOARD) {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  // No environment here to declare a Board, so the merged Board is handed in as discovered.
  const source = "t3-environment:bots/board";
  vi.mocked(useBoardData).mockReturnValue({
    data: parseBoardPayload(board),
    error: null,
    lastFetchedAt: null,
    loading: false,
    boards: [],
    source,
    unanswered: [],
    unasked: [],
    failed: [],
    refresh: () => {},
    catchUp: () => Promise.resolve(),
  });
  stack.defer(() => vi.mocked(useBoardData).mockRestore());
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
    const scope = page.getByRole("button", { name: /^Board scope:/ });
    await expect.element(scope).toHaveAttribute("aria-label", "Board scope: Eagle Eye");
    expect(text()).not.toContain("Close the month?");

    await scope.click();
    await page.getByRole("menuitemradio", { name: "All bots" }).click();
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
    await scope.click();
    await page.getByRole("menuitemradio", { name: "Eagle Eye" }).click();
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
    expect(page.getByRole("button", { name: /^Board scope:/ }).elements()).toHaveLength(0);

    await page.getByRole("button", { name: /^Bot:/ }).click();
    await page.getByRole("menuitemradio", { name: "Penny" }).click();
    await vi.waitFor(() => expect(text()).not.toContain("Review the PR?"));
    expect(boardSurface(ref)).toMatchObject({ scope: "finance" });
  });

  it("lines every row's time up in one column and steps through items from the keyboard", async () => {
    using stack = new DisposableStack();
    await setup(stack);
    // A live thread waiting on approval, so Needs you holds a thread row too.
    const waiting = {
      ...shell("Eagle approval", eagle),
      hasPendingApprovals: true,
      updatedAt: "2026-11-28T07:00:00.000Z",
    };
    vi.mocked(useVisibleThreadShells).mockReturnValue([eagleMain, pennyMain, sideThread, waiting]);
    const ref = refOf(eagleMain);
    useRightPanelStore.getState().openBoard(ref, { itemKey: null, scope: "all" });
    await using _screen = await render(<BoardTabHarness threadRef={ref} />);

    const closeMonth = page.getByRole("button", { name: /Close the month\?/ });
    await expect.element(closeMonth).toBeVisible();
    await expect.element(page.getByRole("button", { name: /Eagle approval/ })).toBeVisible();
    // Thread rows, items with no hand-off and Penny's item with Open in Penny on hover.
    const timeRights = () =>
      [...document.querySelectorAll("[data-board-time]")].map((time) =>
        Math.round(time.getBoundingClientRect().right),
      );
    expect(timeRights()).toHaveLength(4);
    expect(new Set(timeRights()).size).toBe(1);
    await closeMonth.hover();
    const openInPenny = page.getByRole("button", { name: "Open in Penny" });
    await expect.element(openInPenny).toBeVisible();
    expect(new Set(timeRights()).size).toBe(1);
    expect(Math.round(openInPenny.element().getBoundingClientRect().right)).toBe(timeRights()[0]);

    // From the list: the arrows move focus, Enter opens, the stepper moves without wrapping and
    // Escape goes back. With an item open the arrows scroll its details.
    const focusedRow = () => document.activeElement?.getAttribute("data-board-row");
    await page.getByRole("button", { name: /^View:/ }).click();
    await page.getByRole("menuitemradio", { name: /^Needs you/ }).click();
    await userEvent.click(page.getByTestId("board-right-panel-tab").element(), {
      position: { x: 200, y: 700 },
    });
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(focusedRow()).toBe("eagle-eye/reviewPr");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Details for reviewPr.")).toBeVisible();
    const position = () =>
      document.querySelector('[role="group"][aria-label="Item navigation"]')?.textContent;
    expect(position()).toMatch(/1\s*of\s*3/);
    await expect
      .element(page.getByRole("button", { name: "Previous item" }))
      .toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{ArrowDown}");
    expect(boardSurface(ref)).toMatchObject({ itemKey: "eagle-eye/reviewPr" });
    await page.getByRole("button", { name: "Next item" }).click();
    await page.getByRole("button", { name: "Next item" }).click();
    await expect.element(page.getByText("Details for closeMonth.")).toBeVisible();
    expect(position()).toMatch(/3\s*of\s*3/);
    (page.getByRole("button", { name: "Next item" }).element() as HTMLElement).click();
    expect(boardSurface(ref)).toMatchObject({ itemKey: "finance/closeMonth" });
    await page.getByRole("button", { name: "Previous item" }).click();
    await expect.element(page.getByText("Details for shipFix.")).toBeVisible();

    // A field in the tab keeps its keys.
    const field = document.createElement("input");
    page.getByTestId("board-right-panel-tab").element().append(field);
    field.focus();
    await userEvent.keyboard("k{Escape}");
    expect(field.value).toBe("k");
    expect(boardSurface(ref)).toMatchObject({ itemKey: "eagle-eye/shipFix" });
    field.remove();

    await page.getByRole("button", { name: "Next item" }).click();
    await userEvent.keyboard("{Escape}");
    await expect.element(closeMonth).toBeVisible();
    expect(boardSurface(ref)).toMatchObject({ itemKey: null });
    expect(focusedRow()).toBe("finance/closeMonth");
  });

  it("narrows the tab with the Board's saved domain and label picks, and shows each item's tags", async () => {
    using stack = new DisposableStack();
    await setup(stack, {
      ...BOARD,
      desks: [
        {
          ...desk("Eagle Eye", "eagle-eye", [
            item("reviewPr", "Review the PR?", { domain: "web", labels: ["review"] }),
            item("shipFix", "Ship the fix?", { domain: "ops", labels: [] }),
          ]),
          domains: [
            { slug: "web", label: "Web app", color: "#2563eb" },
            { slug: "ops", label: "Ops", color: "#64748b" },
          ],
          labels: ["review"],
        },
      ],
    });
    localStorage.setItem(
      "t3code:fork:board-tag-filter",
      JSON.stringify({ domains: ["web"], labels: [] }),
    );
    stack.defer(() => localStorage.removeItem("t3code:fork:board-tag-filter"));
    const ref = refOf(eagleMain);
    useRightPanelStore.getState().openBoard(ref);
    await using _screen = await render(<BoardTabHarness threadRef={ref} />);

    const review = page.getByRole("button", { name: /Review the PR\?/ });
    await expect.element(review).toBeVisible();
    expect(text()).not.toContain("Ship the fix?");
    expect(review.element().textContent).toContain("Web app");
    expect(review.element().textContent).toContain("#review");
    await expect.element(page.getByRole("button", { name: /^Filter by label:/ })).toBeVisible();
    await page.getByRole("button", { name: "Filter by domain: Web app" }).click();
    await page.getByRole("menuitemcheckbox", { name: "All domains" }).click();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("button", { name: /Ship the fix\?/ })).toBeVisible();
    expect(JSON.parse(localStorage.getItem("t3code:fork:board-tag-filter") ?? "null")).toEqual({
      domains: [],
      labels: [],
    });
  });

  it("shows an item's domain except under its domain's heading", async () => {
    using stack = new DisposableStack();
    await setup(stack, {
      ...BOARD,
      desks: [
        {
          ...desk("Eagle Eye", "eagle-eye", [
            item("reviewPr", "Review the PR?", { domain: "web" }),
            item("shipFix", "Ship the fix?", { domain: "ops" }),
            item("parkIt", "Park it?", { domain: "ops", when: "later" }),
          ]),
          domains: [
            { slug: "web", label: "Web app", color: "#2563eb" },
            { slug: "ops", label: "Ops", color: "#64748b" },
          ],
          labels: [],
        },
      ],
    });
    localStorage.setItem("t3code:fork:board-grouping", JSON.stringify("domain"));
    stack.defer(() => localStorage.removeItem("t3code:fork:board-grouping"));
    const ref = refOf(eagleMain);
    useRightPanelStore.getState().openBoard(ref);
    await using _screen = await render(<BoardTabHarness threadRef={ref} />);

    const review = page.getByRole("button", { name: /Review the PR\?/ });
    await expect.element(review).toBeVisible();
    await expect.element(page.getByRole("group", { name: "Web app" })).toBeVisible();
    expect(review.element().textContent).not.toContain("Web app");
    await page.getByRole("button", { name: /^Later/ }).click();
    const parked = page.getByRole("button", { name: /Park it\?/ });
    await expect.element(parked).toBeVisible();
    expect(parked.element().textContent).toContain("Ops");
  });

  it("leaves the open item alone while its image preview has the keys", async () => {
    using stack = new DisposableStack();
    await setup(stack, {
      ...BOARD,
      desks: [
        desk("Eagle Eye", "eagle-eye", [
          item("reviewPr", "Review the PR?", {
            // An icon public/ already serves; ChatMarkdown drops data: URLs.
            body: `![Board preview](${location.origin}/favicon-32x32.png)`,
          }),
          item("shipFix", "Ship the fix?"),
        ]),
      ],
    });
    const ref = refOf(eagleMain);
    useRightPanelStore.getState().openBoard(ref, { itemKey: "eagle-eye/reviewPr", scope: "all" });
    await using _screen = await render(<BoardTabHarness threadRef={ref} />);

    await page.getByAltText("Board preview").click();
    const closePreview = page.getByRole("button", { name: "Close image preview" });
    await expect.element(closePreview).toBeVisible();
    closePreview.element().focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(boardSurface(ref)).toMatchObject({ itemKey: "eagle-eye/reviewPr" });
    closePreview.element().focus();
    await userEvent.keyboard("{Escape}");
    expect(boardSurface(ref)).toMatchObject({ itemKey: "eagle-eye/reviewPr" });
  });

  it("unfolds the fold and focuses its row on Escape from a folded item so ↓ continues from there", async () => {
    using stack = new DisposableStack();
    await setup(stack, {
      ...BOARD,
      desks: [
        desk("Eagle Eye", "eagle-eye", [
          item("reviewPr", "Review the PR?"),
          item("blockedOne", "Blocked one?", { banner: "waiting" }),
          item("blockedTwo", "Blocked two?", { banner: "waiting" }),
        ]),
      ],
    });
    const ref = refOf(eagleMain);
    useRightPanelStore.getState().openBoard(ref, { scope: "all" });
    await using _screen = await render(<BoardTabHarness threadRef={ref} />);

    await expect
      .element(page.getByRole("button", { name: /^Not ready/ }))
      .toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: /Review the PR\?/ }).click();
    await expect.element(page.getByText("Details for reviewPr.")).toBeVisible();
    // Step into the collapsed Not ready fold, then Escape back to the list.
    await page.getByRole("button", { name: "Next item" }).click();
    await expect.element(page.getByText("Details for blockedOne.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("button", { name: /^Not ready/ }))
      .toHaveAttribute("aria-expanded", "true");
    expect(document.activeElement?.getAttribute("data-board-row")).toBe("eagle-eye/blockedOne");
    // ↓ continues to the next row instead of resetting to the top of the list.
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement?.getAttribute("data-board-row")).toBe("eagle-eye/blockedTwo");
  });
});
