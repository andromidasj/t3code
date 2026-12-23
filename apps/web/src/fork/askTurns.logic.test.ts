import { describe, expect, it } from "vite-plus/test";

import {
  askOpenRound,
  askReplyLine,
  askReturn,
  askReturnMark,
  askRounds,
  askTurnsHold,
  findMessageAsk,
  parseAskReply,
  splitBoardMessage,
} from "./askTurns.logic";
import { parseBoardPayload, type BoardTurnEntry } from "./boardData";

let minute = 0;
const at = () => `2026-12-01T10:${String(minute++).padStart(2, "0")}:00.000Z`;
const said = (text: string, messageId = `m${minute}`): BoardTurnEntry => ({
  at: at(),
  by: "josh",
  kind: "message",
  text,
  environmentId: "env",
  threadId: "thread",
  messageId,
});
const bot = (kind: string, text = ""): BoardTurnEntry => ({ at: at(), by: "bot", kind, text });

describe("rounds", () => {
  it("end at each reply, and leave snoozes and parks out", () => {
    const first = said("Two things to fix");
    const working = bot("working", "Fixing both");
    const follow = said("And a third");
    const reply = bot("reply", "All three are fixed.");
    const again = said("Ship it");
    const turns = [first, working, follow, reply, said("Snooze until 2026-12-02 9:00 AM"), again];
    expect(askRounds(turns)).toEqual([
      { messages: [first, follow], working, end: reply },
      { messages: [again], working: null, end: null },
    ]);
    expect(askOpenRound({ turn: "bot", turns })?.round.messages).toEqual([again]);
    expect(askReturn({ turn: "bot", turns })).toBeNull();
  });

  it("read a rewrite just before its reply as one return", () => {
    const sent = said("Shorter please");
    const reply = bot("reply", "It's half as long now.");
    const returned = askReturn({ turn: "josh", turns: [sent, bot("changed"), reply] });
    expect(returned).toEqual({ entry: reply, message: sent, earlier: [] });
  });

  it("keep a reply in front once the ask it opens is snoozed", () => {
    const reply = bot("reply", "Ready.");
    const turns = [said("Go"), reply, said("Park")];
    expect(askReturn({ turn: "josh", turns })?.entry).toBe(reply);
  });

  it("mark an ask unread each time it comes back, and not for what the user sends", () => {
    const turns = [said("Go"), bot("reply", "Done.")];
    const mark = askReturnMark({ turns });
    expect(askReturnMark({ turns: [...turns, said("Thanks, one more")] })).toBe(mark);
    expect(askReturnMark({ turns: [...turns, said("More"), bot("changed")] })).not.toBe(mark);
    expect(askReturnMark({})).toBe("");
  });
});

it("a stored answer counts as caught up by its id, its time for an old one, or a later reply", () => {
  const sent = said("Go", "message-1");
  const held = { sentAt: sent.at, messageId: "message-1" };
  expect(askTurnsHold([sent], held)).toBe(true);
  // Another message at the same time isn't it.
  expect(askTurnsHold([sent], { ...held, messageId: "message-2" })).toBe(false);
  expect(askTurnsHold([sent], { sentAt: sent.at })).toBe(true);
  expect(askTurnsHold([], { sentAt: sent.at })).toBe(false);
  expect(askTurnsHold([bot("working")], held)).toBe(false);
  expect(askTurnsHold([bot("reply", "Done.")], held)).toBe(true);
});

describe("a reply", () => {
  it("lists what needs the user first, then what was left out, then what's done", () => {
    expect(
      parseAskReply(
        "2 of 4 are done.\n- [x] First\n- [?] Pick one. [See both](https://example.com/a)\n- [-] Kept, for legal\n- [X] Last",
      ),
    ).toEqual({
      lead: "2 of 4 are done.",
      points: [
        { state: "needs", text: "Pick one. [See both](https://example.com/a)" },
        { state: "left", text: "Kept, for legal" },
        { state: "done", text: "First" },
        { state: "done", text: "Last" },
      ],
      rest: "",
    });
  });

  it.each([
    ["plain text", "Nothing to list.", { lead: "Nothing to list.", points: [], rest: "" }],
    ["an unknown mark", "Hi\n- [ ] todo", { lead: "Hi\n- [ ] todo", points: [], rest: "" }],
    ["an empty point", "Hi\n- [x]\n- [x]   ", { lead: "Hi", points: [], rest: "" }],
    [
      "points in a code block",
      "Hi\n```\n- [x] not one\n```",
      { lead: "Hi\n```\n- [x] not one\n```", points: [], rest: "" },
    ],
    [
      "a point over several lines, then text",
      "Hi\r\n- [x] One\r\n  and more\r\n\r\n  still\r\n\r\nAfter",
      { lead: "Hi", points: [{ state: "done", text: "One\nand more\n\nstill" }], rest: "After" },
    ],
    [
      "a code block with blank lines under a point, then one of its own line",
      "- [?] Run this:\n  ```sh\n  a\n\nb\n- [x] not one\n  ```\n  Then say so\n- [x] ```\n\n  c\n  ```\n\nAfter",
      {
        lead: "",
        points: [
          {
            state: "needs",
            text: "Run this:\n```sh\na\n\nb\n- [x] not one\n```\nThen say so",
          },
          { state: "done", text: "```\n\nc\n```" },
        ],
        rest: "After",
      },
    ],
    [
      "a plain item between points",
      "- [x] One\n- plain\n- [?] Two",
      {
        lead: "",
        points: [
          { state: "needs", text: "Two" },
          { state: "done", text: "One" },
        ],
        rest: "- plain",
      },
    ],
  ])("reads %s", (_name, text, expected) => {
    expect(parseAskReply(text)).toEqual(expected);
  });

  it("gives a list its first line as plain text", () => {
    expect(askReplyLine("\n**Done**, see [the fix](https://example.com).\nMore")).toBe(
      "Done, see the fix.",
    );
    expect(askReplyLine("- [x] Shipped `1.2`\n- [?] Announce it?")).toBe("Announce it?");
    expect(askReplyLine("")).toBe("");
  });
});

describe("a sent message", () => {
  const known = (id: string) => id !== "gone";

  it("splits at each ask it names, and leaves unknown ones as text", () => {
    expect(splitBoardMessage("Board a: Yes\nand more\n\nBoard b.1:  No", known)).toEqual([
      { itemId: "a", prefix: "Board a: ", text: "Yes\nand more" },
      { itemId: "b.1", prefix: "Board b.1:  ", text: "No" },
    ]);
    expect(splitBoardMessage("Board gone: Yes\nBoard a: No", known)).toEqual([
      { itemId: null, prefix: "", text: "Board gone: Yes" },
      { itemId: "a", prefix: "Board a: ", text: "No" },
    ]);
    expect(splitBoardMessage("Board gone: Yes", known)).toBeNull();
    expect(splitBoardMessage("See this\nBoard a: Yes", known)).toBeNull();
    expect(splitBoardMessage("Board meeting notes", known)).toBeNull();
  });

  it("means the ask of the desk its thread belongs to when two share an id", () => {
    const data = parseBoardPayload({
      desks: [
        { name: "One", slug: "one", items: [{ id: "x", ask: "First" }] },
        {
          name: "Two",
          slug: "two",
          items: [{ id: "x", ask: "Second", thread: "t3-thread://v2/env/thread" }],
        },
        { name: "Old", slug: "old", done: [{ id: "y", ask: "Closed", closedAt: at() }] },
      ],
    });
    const find = (id: string, threadId: string) =>
      findMessageAsk(data, id, { environmentId: "env", threadId })?.key;
    expect(find("x", "thread")).toBe("two/x");
    expect(find("x", "elsewhere")).toBe("one/x");
    expect(find("y", "thread")).toBe("old/y");
    expect(find("z", "thread")).toBeUndefined();
  });
});
