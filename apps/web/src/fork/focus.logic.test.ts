import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import type { BoardItem } from "./boardData";
import {
  EMPTY_FOCUS_QUEUE,
  focusProgress,
  focusReason,
  focusWaiting,
  foldAskBody,
  inlineOptions,
  nextFocus,
  reconcileFocusQueue,
  shownFocusQueue,
  splitFocus,
  stableRows,
  stepFocus,
  type FocusRow,
} from "./focus.logic";
import type { InboxItemEntry, InboxRequestEntry } from "./inbox.logic";

const NOW = Date.parse("2026-12-18T20:00:00Z");

const ask = (key: string, fields: Partial<BoardItem> = {}): InboxItemEntry =>
  ({
    kind: "item",
    key,
    row: {
      key,
      item: {
        labels: [],
        when: "anytime",
        startsAt: null,
        unblocks: [],
        reach: 0,
        checked: null,
        ...fields,
      },
    },
    sent: null,
    at: null,
    wakeAt: null,
  }) as unknown as InboxItemEntry;

const request = (thread: string, id: string): InboxRequestEntry =>
  ({
    kind: "request",
    key: `bots:${thread}:${id}`,
    thread: { environmentId: "bots", id: thread } as unknown as EnvironmentThreadShell,
    request: "approval",
    at: null,
    more: 0,
  }) as unknown as InboxRequestEntry;

const returned: Partial<BoardItem> = {
  turn: "josh",
  turns: [
    { at: "2026-12-18T10:00:00Z", by: "josh", kind: "message", text: "Why blue?" },
    { at: "2026-12-18T11:00:00Z", by: "bot", kind: "reply", text: "It prints better." },
  ],
};

describe("splitFocus", () => {
  it("takes requests, urgent, now, due and returned asks for today, and leaves the rest", () => {
    const rows = [
      ask("urgent", { labels: ["urgent"] }),
      ask("now", { when: "now" }),
      ask("due", { when: "now", startsAt: "2026-12-18T19:00:00Z" }),
      ask("back", returned),
      ask("someday"),
      // Snoozed and brought back by hand: a moved ask isn't a returned one.
      ask("moved", {
        turn: "josh",
        turns: [{ at: "2026-12-18T10:00:00Z", by: "josh", kind: "message", text: "Park" }],
      }),
    ];
    const model = { needs: rows, requests: [request("t1", "r1")] };
    expect(
      Object.fromEntries(
        [...rows, model.requests[0]!].map((row) => [row.key, focusReason(row, NOW)]),
      ),
    ).toEqual({
      urgent: "urgent",
      now: "now",
      due: "due",
      back: "returned",
      someday: null,
      moved: null,
      "bots:t1:r1": "request",
    });
    const { today, wait } = splitFocus(model, NOW);
    expect(today.map((row) => row.key).toSorted()).toEqual([
      "back",
      "bots:t1:r1",
      "due",
      "now",
      "urgent",
    ]);
    expect(wait.map((row) => row.key)).toEqual(["someday", "moved"]);
  });

  it("keeps a row the sitting took when its bot no longer calls it urgent", () => {
    const { today, wait } = splitFocus({ needs: [ask("a"), ask("b")], requests: [] }, NOW, ["b"]);
    expect(today.map((row) => row.key)).toEqual(["b"]);
    expect(wait.map((row) => row.key)).toEqual(["a"]);
  });
});

describe("reconcileFocusQueue", () => {
  const start = (...rows: FocusRow[]) => reconcileFocusQueue(EMPTY_FOCUS_QUEUE, rows);

  it("holds its order while the Inbox reorders, and lets new rows join the end", () => {
    const queue = start(ask("a"), ask("b"), ask("c"));
    const next = reconcileFocusQueue(queue, [ask("new"), ask("c"), ask("a"), ask("b")]);
    expect(next.order).toEqual(["a", "b", "c", "new"]);
    expect(reconcileFocusQueue(next, [ask("b"), ask("new"), ask("c"), ask("a")])).toBe(next);
  });

  it("counts an answered row as done, and offers one that comes back at the end", () => {
    const answered = reconcileFocusQueue(start(ask("a"), ask("b"), ask("c")), [ask("b"), ask("c")]);
    expect(focusProgress(answered, "b")).toEqual({ place: 2, total: 3, left: 2 });
    const back = reconcileFocusQueue(answered, [ask("a"), ask("b"), ask("c")]);
    expect(back).toEqual({ order: ["b", "c", "a"], done: [] });
  });

  it("puts a thread's next request where the one just settled was", () => {
    const queue = start(request("t1", "r1"), ask("b"));
    const next = reconcileFocusQueue(queue, [ask("b"), request("t1", "r2")]);
    expect(next.order).toEqual(["bots:t1:r1", "bots:t1:r2", "b"]);
    expect(nextFocus(next, "bots:t1:r1")).toBe("bots:t1:r2");
    const only = reconcileFocusQueue(start(request("t1", "r1")), [request("t1", "r2")]);
    expect(focusProgress(only, "bots:t1:r2")).toEqual({ place: 2, total: 2, left: 1 });
  });

  it("doesn't call a row done because its machine stopped answering", () => {
    const queue = start(ask("a"), ask("b"));
    const offline = reconcileFocusQueue(queue, [ask("b")], (key) => key === "a");
    expect(offline).toBe(queue);
  });

  it("starts over once everything is done", () => {
    const cleared = reconcileFocusQueue(start(ask("a"), ask("b")), []);
    expect(focusWaiting(cleared)).toEqual([]);
    expect(focusProgress(cleared, null)).toEqual({ place: null, total: 2, left: 0 });
    expect(reconcileFocusQueue(cleared, [ask("c")])).toEqual({ order: ["c"], done: [] });
  });
});

describe("moving through the queue", () => {
  const queue = { order: ["a", "b", "c", "d"], done: ["c"] };

  it("goes on to the next row, then back to the earliest one passed over", () => {
    expect(nextFocus(queue, null)).toBe("a");
    expect(nextFocus(queue, "b")).toBe("d");
    expect(nextFocus(queue, "d")).toBe("a");
    expect(nextFocus({ order: ["a"], done: [] }, "a")).toBeNull();
  });

  it("steps over finished rows and stops at the ends", () => {
    expect(stepFocus(queue, "b", 1)).toBe("d");
    expect(stepFocus(queue, "d", -1)).toBe("b");
    expect(stepFocus(queue, "a", -1)).toBeNull();
    expect(stepFocus(queue, "c", 1)).toBe("d");
    expect(stepFocus(queue, "elsewhere", 1)).toBe("a");
  });
});

describe("foldAskBody", () => {
  const prose = (count: number) => Array.from({ length: count }, () => "word").join(" ");

  it("folds at the first heading and says what is inside", () => {
    const details = [
      "Both are ready.",
      "",
      "## Test prints",
      "",
      "| Cover | Cost |",
      "| --- | --- |",
      "| Harbor | 4 |",
      "",
      prose(40),
      "",
      "![proof](a.png)",
      "",
      "```",
      "# not a heading",
      "```",
    ].join("\n");
    const { lead, rest } = foldAskBody("I'd use the harbor photo.", details);
    expect(lead).toBe("Both are ready.");
    expect(rest?.contents).toEqual({ tables: 1, code: 1, images: 1, lists: 0, paragraphs: 1 });
    expect(rest?.text.startsWith("## Test prints\n\n| Cover | Cost |")).toBe(true);
  });

  it("shows everything without a summary, or when little would be left to unfold", () => {
    const long = `${prose(200)}\n\n${prose(200)}`;
    expect(foldAskBody("", long)).toEqual({ lead: long, rest: null });
    expect(foldAskBody("Yes.", `${prose(80)}\n\nOne more line.`).rest).toBeNull();
    expect(foldAskBody("Yes.", "## Note\n\nShort.").rest).toBeNull();
  });

  it("folds after about 90 words, never inside a fence or a list", () => {
    const paragraphs = foldAskBody("Yes.", [prose(50), prose(50), prose(50)].join("\n\n"));
    expect(paragraphs.lead).toBe(`${prose(50)}\n\n${prose(50)}`);
    const fence = `\`\`\`\n${prose(100)}\n\n# still code\n\n${prose(10)}\n\`\`\``;
    expect(foldAskBody("Yes.", `${prose(20)}\n\n${fence}`).rest?.text).toBe(fence);
    const list = `1. ${prose(60)}\n\n   ${prose(10)}\n\n2. ${prose(60)}`;
    expect(foldAskBody("Yes.", `Intro.\n\n${list}`)).toMatchObject({
      lead: "Intro.",
      rest: { text: list, contents: { lists: 1, paragraphs: 0 } },
    });
  });

  it("gives each part the link definitions it uses", () => {
    const details = `See [the proof][p].\n\n## More\n\n${prose(40)} [cost][c]\n\n[p]: https://a.test\n[c]: https://b.test`;
    const { lead, rest } = foldAskBody("Yes.", details);
    expect(lead).toBe("See [the proof][p].\n\n[p]: https://a.test");
    expect(rest?.text.endsWith("[c]: https://b.test")).toBe(true);
    expect(rest?.text).not.toContain("a.test");
  });
});

describe("the can wait list", () => {
  const row = (key: string, note = "") => ({ key, note });

  it("holds its rows in place, reads each as it is now, and lets new ones join the end", () => {
    const kept = [row("a"), row("b"), row("c")];
    const changed = row("c", "changed");
    const hold = (gone: { key: string }) => (gone.key === "b" ? row("b", "answered") : null);
    expect(stableRows(kept, [row("new"), changed, kept[1]!], hold)).toEqual([
      kept[1],
      changed,
      row("new"),
    ]);
    expect(stableRows(kept, [changed, kept[0]!], hold)).toEqual([
      kept[0],
      row("b", "answered"),
      changed,
    ]);
    expect(stableRows(kept, kept.toReversed(), hold)).toBe(kept);
  });

  it("offers answers on the row only where every label fits whole", () => {
    const options = (...labels: string[]) => labels.map((label) => ({ label }));
    const short = options("Yes", "No", "Ask me again");
    expect(inlineOptions(short)).toBe(short);
    expect(inlineOptions([])).toBeNull();
    expect(inlineOptions(options("A", "B", "C", "D"))).toBeNull();
    expect(inlineOptions(options("Go with the harbor photo", "Try another one"))).toBeNull();
  });
});

it("steps over a row whose machine is away, which keeps its place for later", () => {
  const queue = { order: ["a", "b", "c"], done: [] };
  const shown = shownFocusQueue(queue, (key) => key !== "b");
  expect(nextFocus(shown, "a")).toBe("c");
  expect(focusProgress(shown, "a")).toMatchObject({ place: 1, total: 2 });
  expect(shownFocusQueue(queue, () => true)).toBe(queue);
});
