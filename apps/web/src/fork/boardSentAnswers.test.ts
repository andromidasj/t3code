import { describe, expect, it } from "vite-plus/test";

import type { BoardData, BoardItem } from "./boardData";
import {
  boardAnswerFingerprint,
  boardSentAsk,
  findBoardSentAnswer,
  readBoardSentAnswers,
  recordBoardSentAnswer,
  rememberBoardSentAnswer,
  reviseBoardSentAnswer,
  withAnswersFromHere,
  type BoardSentAnswer,
} from "./boardSentAnswers";
import { useInboxUiStore } from "./inboxUiStore";

const SENT_AT = "2026-12-11T15:00:00.000Z";
const NOW = Date.parse(SENT_AT) + 60_000;

const item = (overrides: Partial<BoardItem> = {}): BoardItem => ({
  id: "a",
  type: "decide",
  ask: "Pick a spot",
  when: "now",
  unblocks: [],
  banner: null,
  path: "",
  body: "",
  checked: "2026-12-11T08:00:00-06:00",
  rank: 0,
  reach: 0,
  domain: null,
  labels: [],
  summary: "It reads warm.",
  options: [],
  thread: null,
  details: null,
  startsAt: null,
  folds: [],
  status: null,
  ...overrides,
});

const board = (entry: BoardItem): BoardData => ({
  built: "",
  desks: [
    {
      name: "Chief",
      slug: "chief",
      items: [entry],
      done: [],
      rows: [],
      today: [],
      errors: [],
      domains: [],
      labels: [],
      thread: null,
    },
  ],
});

const sent = (entry: BoardItem, overrides: Partial<BoardSentAnswer> = {}) =>
  recordBoardSentAnswer({}, "chief/a", {
    answer: "Done",
    fingerprint: boardAnswerFingerprint(entry),
    sentAt: SENT_AT,
    environmentId: "env",
    threadId: "t",
    ...overrides,
  });

const statusOf = (data: BoardData | null) => data?.desks[0]?.items[0]?.status;

describe("answers sent from this Mac", () => {
  it("show the item in progress until the bot checks it again, then the data decides", () => {
    const answered = item();
    expect(statusOf(withAnswersFromHere(board(answered), sent(answered), NOW))).toBe("working");
    // The bot took it up: its own status stands, and the answer still locks the buttons.
    const working = item({ status: "working", checked: "2026-12-11T09:05:00-06:00" });
    expect(findBoardSentAnswer(sent(answered), "chief/a", working)?.answer).toBe("Done");
    // The bot finished and still needs Josh: the item is ready and can be answered again.
    const asksAgain = item({ checked: "2026-12-11T09:30:00-06:00" });
    expect(statusOf(withAnswersFromHere(board(asksAgain), sent(answered), NOW))).toBeNull();
    expect(findBoardSentAnswer(sent(answered), "chief/a", asksAgain)).toBeNull();
  });

  it("keeps an answer standing when the ask's start passes before the bot picks it up", () => {
    const before = item({ when: "anytime", startsAt: "2026-12-11T10:00:00-06:00" });
    const receipt = sent(before, boardSentAsk(before));
    expect(findBoardSentAnswer(receipt, "chief/a", { ...before, when: "now" })?.answer).toBe(
      "Done",
    );
  });

  it("keeps an answer recorded before folds counted standing on its unchanged, folded ask", () => {
    const folded = item({
      details: "Draft attached.",
      folds: [{ title: "History", text: "Asked twice." }],
    });
    // The revision as builds before folds counted wrote it.
    const revision = JSON.stringify([
      "Pick a spot",
      "It reads warm.",
      "Draft attached.",
      "",
      "decide",
      [],
      null,
      [],
      "now",
      null,
      [],
      0,
      null,
      null,
      null,
    ]);
    const receipt = sent(folded, { revision });
    expect(findBoardSentAnswer(receipt, "chief/a", folded)?.answer).toBe("Done");
    expect(statusOf(withAnswersFromHere(board(folded), receipt, NOW))).toBe("working");
    expect(
      findBoardSentAnswer(receipt, "chief/a", { ...folded, summary: "New facts." }),
    ).toBeNull();
    // Recorded now, a rewritten History asks again.
    const current = sent(folded, boardSentAsk(folded));
    expect(
      findBoardSentAnswer(current, "chief/a", {
        ...folded,
        folds: [{ title: "History", text: "New terms." }],
      }),
    ).toBeNull();
  });

  it("lets go of an answer the bot rewrote the item over, or never picked up", () => {
    const answered = item();
    const rewritten = item({ summary: "New facts." });
    expect(statusOf(withAnswersFromHere(board(rewritten), sent(answered), NOW))).toBeNull();
    const threeHoursLater = NOW + 3 * 60 * 60 * 1000;
    expect(
      statusOf(withAnswersFromHere(board(answered), sent(answered), threeHoursLater)),
    ).toBeNull();
  });

  // r2 #4: the thread's message, edited while queued, is what was sent.
  it("takes a queued edit's text, or drops an answer edited away, and keeps the Sent bar", () => {
    const entry = sent(item())["chief/a"]!;
    rememberBoardSentAnswer("chief/a", entry);
    const notice = { answeredKey: "chief/a", nextKey: "chief/b", spaceId: null, href: null };
    useInboxUiStore.setState({ sentNotice: notice });
    reviseBoardSentAnswer("chief/a", "2026-12-11T16:00:00.000Z", "No");
    expect(readBoardSentAnswers()["chief/a"]?.answer).toBe("Done");
    reviseBoardSentAnswer("chief/a", SENT_AT, "No");
    expect(readBoardSentAnswers()["chief/a"]).toEqual({ ...entry, answer: "No" });
    reviseBoardSentAnswer("chief/a", SENT_AT, null);
    expect(readBoardSentAnswers()["chief/a"]).toBeUndefined();
    expect(useInboxUiStore.getState().sentNotice).toEqual(notice);
  });
});
