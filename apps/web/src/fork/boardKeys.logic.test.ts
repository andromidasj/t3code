import { describe, expect, it } from "vite-plus/test";

import { groupBoardItems, rankBoardItems } from "./board.logic";
import type { BoardData, BoardItem } from "./boardData";
import {
  boardItemSequence,
  boardItemStep,
  boardKeyFromEvent,
  boardKeyRegion,
} from "./boardKeys.logic";

const item = (id: string, overrides: Partial<BoardItem> = {}): BoardItem => ({
  id,
  type: "do",
  ask: `Ask ${id}`,
  when: "now",
  unblocks: [],
  banner: null,
  path: "",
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
});

const DATA: BoardData = {
  built: "2026-12-01T10:00:00-06:00",
  desks: [
    {
      name: "Chief",
      slug: "chief",
      items: [
        item("anytime", { when: "anytime" }),
        item("now", { type: "decide" }),
        item("blocked", { banner: "waits on a reply" }),
        item("parked", { when: "later" }),
      ],
      rows: [],
      today: [],
      errors: [],
      domains: [],
      labels: [],
      thread: null,
    },
    {
      name: "Eagle",
      slug: "eagle",
      items: [item("send", { type: "send" })],
      rows: [],
      today: [],
      errors: [],
      domains: [],
      labels: [],
      thread: null,
    },
  ],
};

describe("boardItemSequence", () => {
  it("follows the list: ready items as grouped, then Not ready, then Later", () => {
    const lists = rankBoardItems(DATA);
    const keys = (grouping: "priority" | "type") =>
      boardItemSequence(groupBoardItems(lists.ready, grouping, DATA), lists).map((row) => row.key);
    expect(keys("priority")).toEqual([
      "chief/now",
      "eagle/send",
      "chief/anytime",
      "chief/blocked",
      "chief/parked",
    ]);
    expect(keys("type")).toEqual([
      "eagle/send",
      "chief/now",
      "chief/anytime",
      "chief/blocked",
      "chief/parked",
    ]);
  });

  it("keeps to the bot filter", () => {
    const lists = rankBoardItems(DATA, "eagle");
    const sequence = boardItemSequence(groupBoardItems(lists.ready, "priority", DATA), lists);
    expect(sequence.map((row) => row.key)).toEqual(["eagle/send"]);
  });
});

describe("boardItemStep", () => {
  const sequence = [{ key: "a" }, { key: "b" }, { key: "c" }];

  it("gives the position and both neighbors, without wrapping at either end", () => {
    expect(boardItemStep(sequence, "b")).toEqual({
      position: 2,
      total: 3,
      previousKey: "a",
      nextKey: "c",
    });
    expect(boardItemStep(sequence, "a")).toMatchObject({ position: 1, previousKey: null });
    expect(boardItemStep(sequence, "c")).toMatchObject({ position: 3, nextKey: null });
  });

  it("has no position for an item the list does not show", () => {
    expect(boardItemStep(sequence, "elsewhere")).toBeNull();
    expect(boardItemStep(sequence, null)).toBeNull();
  });
});

describe("boardKeyFromEvent", () => {
  const press = (key: string, modifiers: Partial<KeyboardEvent> = {}) => ({
    key,
    defaultPrevented: false,
    isComposing: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  });
  const onRow = { closest: () => null };
  const inField = { closest: (selector: string) => (selector.includes("textarea") ? {} : null) };

  it("moves on j/k and the arrows and closes on Escape", () => {
    expect(boardKeyFromEvent(press("j"), onRow)).toEqual({
      type: "move",
      step: 1,
      arrow: false,
    });
    expect(boardKeyFromEvent(press("K"), onRow)).toEqual({
      type: "move",
      step: -1,
      arrow: false,
    });
    expect(boardKeyFromEvent(press("ArrowDown"), onRow)).toEqual({
      type: "move",
      step: 1,
      arrow: true,
    });
    expect(boardKeyFromEvent(press("Escape"), null)).toEqual({ type: "close" });
    expect(boardKeyFromEvent(press("Enter"), onRow)).toBeNull();
  });

  it("opens full screen on ⌘Enter or Ctrl+Enter, not in a field or with Shift or Option", () => {
    expect(boardKeyFromEvent(press("Enter", { metaKey: true }), onRow)).toEqual({
      type: "open-full",
    });
    expect(boardKeyFromEvent(press("Enter", { ctrlKey: true }), onRow)).toEqual({
      type: "open-full",
    });
    expect(boardKeyFromEvent(press("Enter", { metaKey: true }), inField)).toBeNull();
    const shifted = press("Enter", { metaKey: true, shiftKey: true });
    expect(boardKeyFromEvent(shifted, onRow)).toBeNull();
    const optioned = press("Enter", { ctrlKey: true, altKey: true });
    expect(boardKeyFromEvent(optioned, onRow)).toBeNull();
  });

  it("leaves keys in fields, with modifiers or while composing", () => {
    expect(boardKeyFromEvent(press("j"), inField)).toBeNull();
    expect(boardKeyFromEvent(press("Escape"), inField)).toBeNull();
    expect(boardKeyFromEvent(press("j", { metaKey: true }), onRow)).toBeNull();
    expect(boardKeyFromEvent(press("J", { shiftKey: true }), onRow)).toBeNull();
    expect(boardKeyFromEvent(press("ArrowUp", { altKey: true }), onRow)).toBeNull();
    expect(boardKeyFromEvent(press("j", { isComposing: true }), onRow)).toBeNull();
    expect(boardKeyFromEvent(press("j", { defaultPrevented: true }), onRow)).toBeNull();
  });
});

describe("boardKeyRegion", () => {
  // A fake DOM: body, the Board's list region, a row in it, a PR guide button outside any region,
  // and an image preview's Close button portaled out of the details (r2#1).
  const list = { name: "list" };
  const row = { closest: () => list };
  const guide = { closest: () => null };
  const previewClose = { closest: () => null };
  const body = { closest: () => null };
  type Node = typeof list | typeof row | typeof guide | typeof previewClose | typeof body;
  const dialog = (...holds: ReadonlyArray<Node>) => ({
    open: true,
    contains: (node: Node) => holds.includes(node),
  });
  const sheet = dialog(list, row);
  const unrelated = dialog();
  const preview = dialog(previewClose);
  // A keepMounted popup Base UI left in the DOM, closed: the mobile sidebar, the PR composer.
  const closed = { ...dialog(), open: false };
  const root = (menuOpen: boolean, dialogs: ReadonlyArray<ReturnType<typeof dialog>>) =>
    ({
      body,
      querySelector: () => (menuOpen ? {} : null),
      // Only a selector that asks for open or closing layers skips the closed one.
      querySelectorAll: (selector: string) =>
        dialogs.filter((d) => d.open || !selector.includes("[data-open]")),
    }) as unknown as Pick<Document, "body" | "querySelector" | "querySelectorAll">;
  const el = (node: Node | null) => node as unknown as Element | null;

  it.each([
    ["a row with nothing open", row, list, false, [], list],
    ["a row in the sheet that holds the Board", row, null, false, [sheet], list],
    ["body maps to the page's list", body, list, false, [], list],
    ["no focus maps to the page's list", null, list, false, [], list],
    ["body in the tab, which has no body region", body, null, false, [], null],
    ["a PR guide or chat tab outside the Board (x1#1)", guide, list, false, [], null],
    ["a row under an unrelated dialog (r1#1)", row, list, false, [unrelated], null],
    ["a row in the sheet under another dialog", row, null, false, [sheet, unrelated], null],
    [
      "an image preview portaled from the details (r2#1)",
      previewClose,
      null,
      false,
      [preview],
      null,
    ],
    ["a row beside a closed, still-mounted popup (xc#1)", row, list, false, [closed], list],
    ["a row under an open menu", row, list, true, [sheet], null],
  ] as const)("%s", (_case, target, bodyRegion, menuOpen, dialogs, owner) => {
    expect(boardKeyRegion(root(menuOpen, dialogs), el(target), el(bodyRegion))).toBe(owner);
  });
});
