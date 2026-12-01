import { describe, expect, it } from "vite-plus/test";

import { groupBoardItems, rankBoardItems } from "./board.logic";
import type { BoardData, BoardItem } from "./boardData";
import {
  boardItemSequence,
  boardItemStep,
  boardKeyFromEvent,
  boardLayerBlocks,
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
    },
    {
      name: "Eagle",
      slug: "eagle",
      items: [item("send", { type: "send" })],
      rows: [],
      today: [],
      errors: [],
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
    expect(boardKeyFromEvent(press("j"), onRow, false)).toEqual({
      type: "move",
      step: 1,
      arrow: false,
    });
    expect(boardKeyFromEvent(press("K"), onRow, false)).toEqual({
      type: "move",
      step: -1,
      arrow: false,
    });
    expect(boardKeyFromEvent(press("ArrowDown"), onRow, false)).toEqual({
      type: "move",
      step: 1,
      arrow: true,
    });
    expect(boardKeyFromEvent(press("Escape"), null, false)).toEqual({ type: "close" });
    expect(boardKeyFromEvent(press("Enter"), onRow, false)).toBeNull();
  });

  it("opens full screen on ⌘Enter or Ctrl+Enter, not in a field or with Shift or Option", () => {
    expect(boardKeyFromEvent(press("Enter", { metaKey: true }), onRow, false)).toEqual({
      type: "open-full",
    });
    expect(boardKeyFromEvent(press("Enter", { ctrlKey: true }), onRow, false)).toEqual({
      type: "open-full",
    });
    expect(boardKeyFromEvent(press("Enter", { metaKey: true }), inField, false)).toBeNull();
    const shifted = press("Enter", { metaKey: true, shiftKey: true });
    expect(boardKeyFromEvent(shifted, onRow, false)).toBeNull();
    const optioned = press("Enter", { ctrlKey: true, altKey: true });
    expect(boardKeyFromEvent(optioned, onRow, false)).toBeNull();
  });

  it("leaves keys in fields, with modifiers, while composing or under a menu", () => {
    expect(boardKeyFromEvent(press("j"), inField, false)).toBeNull();
    expect(boardKeyFromEvent(press("Escape"), inField, false)).toBeNull();
    expect(boardKeyFromEvent(press("j", { metaKey: true }), onRow, false)).toBeNull();
    expect(boardKeyFromEvent(press("J", { shiftKey: true }), onRow, false)).toBeNull();
    expect(boardKeyFromEvent(press("ArrowUp", { altKey: true }), onRow, false)).toBeNull();
    expect(boardKeyFromEvent(press("j", { isComposing: true }), onRow, false)).toBeNull();
    expect(boardKeyFromEvent(press("j", { defaultPrevented: true }), onRow, false)).toBeNull();
    expect(boardKeyFromEvent(press("j"), onRow, true)).toBeNull();
  });
});

describe("boardLayerBlocks", () => {
  const target = { id: "target" } as unknown as Node;
  const layer = (holdsTarget: boolean) => ({
    contains: (node: Node) => holdsTarget && node === target,
  });
  const root = (menuOpen: boolean, dialogs: ReadonlyArray<ReturnType<typeof layer>>) =>
    ({
      querySelector: () => (menuOpen ? {} : null),
      querySelectorAll: () => dialogs,
    }) as unknown as Pick<Document, "querySelector" | "querySelectorAll">;

  it("lets keys through inside the sheet that holds the Board, not past another dialog or a menu", () => {
    expect(boardLayerBlocks(root(false, []), target)).toBe(false);
    expect(boardLayerBlocks(root(false, [layer(true)]), target)).toBe(false);
    expect(boardLayerBlocks(root(false, [layer(true), layer(false)]), target)).toBe(true);
    expect(boardLayerBlocks(root(true, [layer(true)]), target)).toBe(true);
  });
});
