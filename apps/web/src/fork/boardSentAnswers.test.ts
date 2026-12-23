import { describe, expect, it } from "vite-plus/test";

import type { BoardData, BoardItem } from "./boardData";
import {
  boardAnswerFingerprint,
  boardAnswersClosed,
  boardAnswersHandedBack,
  boardAnswersQuestioned,
  boardAnswersRescheduled,
  boardAnswersSeenWorking,
  boardSentAsk,
  boardSentMessages,
  countBoardAnswerQuestions,
  findBoardSentAnswer,
  findRevisedBoardAnswer,
  forgetBoardSentMessage,
  markBoardAnswers,
  readBoardSentAnswers,
  recordBoardSentAnswer,
  releaseHandedBackAnswers,
  rememberBoardMessage,
  rememberBoardSentAnswer,
  reviseBoardSentAnswer,
  withAnswersFromHere,
  type BoardSentAnswer,
} from "./boardSentAnswers";
import { useInboxUiStore } from "./inboxUiStore";

const SENT_AT = "2026-12-11T15:00:00.000Z";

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
  // eagle-eye, Dec 21: a note its bot appended to the ask brought the answered choices back.
  it("holds the ask through a note, a recheck and anything else but its words and start, however long it takes", () => {
    const asked = item({
      body: "Promote the dev deploy?",
      details: "Promote the dev deploy?",
      options: [
        { label: "Promote", recommended: true },
        { label: "Hold", recommended: false },
      ],
    });
    const receipt = sent(asked, { ...boardSentAsk(asked), answer: "Promote" });
    const noted = "Promote the dev deploy?\n\n9:02 PM: checks are green.";
    for (const later of [
      { ...asked, body: noted, details: noted },
      { ...asked, checked: "2026-12-11T09:30:00-06:00" },
      { ...asked, status: "working", checked: "2026-12-11T09:05:00-06:00" },
      {
        ...asked,
        labels: ["urgent"],
        unblocks: ["b"],
        thread: "t3-thread://v2/e/t",
      },
      { ...asked, options: asked.options.map((option) => ({ ...option, recommended: false })) },
      { ...asked, folds: [{ title: "History", text: "Asked twice." }] },
      // board.py links an item id only while that item is open.
      { ...asked, summary: "It [reads](t3-board://chief/reads.md) warm." },
    ]) {
      expect(findBoardSentAnswer(receipt, "chief/a", later)?.answer).toBe("Promote");
      expect(statusOf(withAnswersFromHere(board(later), receipt))).toBe("working");
      expect(findRevisedBoardAnswer(receipt, "chief/a", later)).toBeNull();
    }
  });

  it("lets go once the question, the summary or a choice reads differently, and says what was answered", () => {
    const asked = item({ options: [{ label: "Promote", recommended: true }] });
    const receipt = sent(asked);
    for (const rewritten of [
      { ...asked, ask: "Pick another spot" },
      { ...asked, summary: "New facts." },
      { ...asked, options: [{ label: "Promote to dev", recommended: true }] },
      { ...asked, options: [...asked.options, { label: "Hold", recommended: false }] },
    ]) {
      expect(findBoardSentAnswer(receipt, "chief/a", rewritten)).toBeNull();
      expect(statusOf(withAnswersFromHere(board(rewritten), receipt))).toBeNull();
      expect(findRevisedBoardAnswer(receipt, "chief/a", rewritten)?.sent.answer).toBe("Done");
    }
  });

  const MONDAY = "2026-12-14T09:00:00-06:00";
  const answerTo = (asked: BoardItem, later: BoardItem) => {
    const receipt = sent(asked, { ...boardSentAsk(asked), answer: "snooze until Monday" });
    const revised = findRevisedBoardAnswer(receipt, "chief/a", later);
    return {
      held: findBoardSentAnswer(receipt, "chief/a", later) !== null,
      revised: revised && { answer: revised.sent.answer, release: revised.release },
    };
  };
  const RELEASED = {
    held: false,
    revised: { answer: "snooze until Monday", release: "rescheduled" },
  };
  const HELD = { held: true, revised: null };

  it("lets go once the desk gives the ask another start after the answer, or parks it", () => {
    const asked = item();
    const dated = item({ startsAt: "2026-12-12T09:00:00-06:00", when: "anytime" });
    expect(answerTo(asked, { ...asked, startsAt: MONDAY, when: "anytime" })).toEqual(RELEASED);
    expect(answerTo(dated, { ...dated, startsAt: MONDAY })).toEqual(RELEASED);
    expect(answerTo(asked, { ...asked, when: "later" })).toEqual(RELEASED);
    expect(answerTo(dated, { ...dated, startsAt: null, when: "later" })).toEqual(RELEASED);
    expect(
      answerTo(asked, { ...asked, startsAt: MONDAY, summary: "New facts." }).revised?.release,
    ).toBe("reworded");
  });

  it("holds through the start the ask already had, one before the answer, and one cleared", () => {
    const dated = item({ startsAt: MONDAY, when: "anytime" });
    expect(answerTo(dated, dated)).toEqual(HELD);
    // The start has passed, written in another zone.
    expect(answerTo(dated, { ...dated, startsAt: "2026-12-14T15:00:00Z", when: "now" })).toEqual(
      HELD,
    );
    expect(answerTo(dated, { ...dated, startsAt: null, when: "now" })).toEqual(HELD);
    expect(answerTo(item(), item({ startsAt: "2026-12-11T08:00:00-06:00" }))).toEqual(HELD);
    const parked = item({ when: "later" });
    expect(answerTo(parked, parked)).toEqual(HELD);
  });

  it("holds an older build's answer, which kept no start, through a new one", () => {
    const receipt = sent(item());
    for (const later of [item({ startsAt: MONDAY }), item({ when: "later" })]) {
      expect(findBoardSentAnswer(receipt, "chief/a", later)?.answer).toBe("Done");
      expect(boardAnswersRescheduled(board(later), receipt)).toEqual([]);
    }
  });

  it("stays let go once the desk clears the start it set, until another answer", () => {
    const asked = item();
    const answer = (sentAt: string) => sent(asked, { ...boardSentAsk(asked), sentAt })["chief/a"]!;
    const see = (later: BoardItem) => {
      markBoardAnswers(
        boardAnswersRescheduled(board(later), readBoardSentAnswers()),
        "rescheduled",
      );
      return findBoardSentAnswer(readBoardSentAnswers(), "chief/a", later) !== null;
    };
    rememberBoardSentAnswer("chief/a", answer(SENT_AT));
    expect(see(asked)).toBe(true);
    expect(see({ ...asked, startsAt: MONDAY })).toBe(false);
    expect(see(asked)).toBe(false);
    rememberBoardSentAnswer("chief/a", answer("2026-12-14T16:00:00.000Z"));
    expect(see(asked)).toBe(true);
  });

  const answered = (...questions: ReadonlyArray<string>) =>
    `Notes.\n\n## Your questions\n${questions.map((text) => `### ${text}\nAn answer.\n`).join("")}`;

  it("lets go, naming no answer, once its bot answers another question on it, not on an edit", () => {
    const asked = item({ details: answered("What is it?") });
    const receipt = sent(asked, { ...boardSentAsk(asked), answer: "who signs?" });
    const held = (later: BoardItem) => findBoardSentAnswer(receipt, "chief/a", later) !== null;
    expect(held(asked)).toBe(true);
    expect(held({ ...asked, details: answered("What is it, in short?") })).toBe(true);
    const more = { ...asked, details: answered("What is it?", "Who signs?") };
    expect(held(more)).toBe(false);
    expect(findRevisedBoardAnswer(receipt, "chief/a", more)).toBeNull();
    expect(statusOf(withAnswersFromHere(board(more), receipt))).toBeNull();
    // It stays let go once the bot tidies the entries away.
    rememberBoardSentAnswer("chief/a", receipt["chief/a"]!);
    markBoardAnswers(boardAnswersQuestioned(board(more), readBoardSentAnswers()), "questioned");
    expect(findBoardSentAnswer(readBoardSentAnswers(), "chief/a", asked)).toBeNull();
  });

  it("counts an older build's answer from the questions its ask has at first sight", () => {
    const asked = item({ details: answered("What is it?") });
    const more = { ...asked, details: answered("What is it?", "Who signs?") };
    rememberBoardSentAnswer("chief/a", sent(asked)["chief/a"]!);
    countBoardAnswerQuestions(board(asked), readBoardSentAnswers());
    expect(findBoardSentAnswer(readBoardSentAnswers(), "chief/a", asked)).not.toBeNull();
    // Counted once, so a later read doesn't take the new entry for its own.
    countBoardAnswerQuestions(board(more), readBoardSentAnswers());
    expect(findBoardSentAnswer(readBoardSentAnswers(), "chief/a", more)).toBeNull();
  });

  it("lets go of an ask its desk closed after the answer, once the same id is open again", () => {
    const asked = item();
    rememberBoardSentAnswer("chief/a", sent(asked)["chief/a"]!);
    const read = (open: boolean, closedAt: string | null): BoardData => {
      const data = board(asked);
      const done =
        closedAt === null
          ? []
          : [
              {
                id: "a",
                ask: asked.ask,
                type: asked.type,
                summary: asked.summary,
                domain: null,
                labels: [],
                thread: null,
                closedAt,
              },
            ];
      return { ...data, desks: [{ ...data.desks[0]!, items: open ? [asked] : [], done }] };
    };
    const see = (data: BoardData) => {
      markBoardAnswers(boardAnswersClosed(data, readBoardSentAnswers()), "closed");
      return findBoardSentAnswer(readBoardSentAnswers(), "chief/a", asked)?.answer ?? null;
    };
    // Still open, over an earlier ask of the same id that closed before the answer.
    expect(see(read(true, "2026-12-11T14:00:00.000Z"))).toBe("Done");
    see(read(false, "2026-12-11T16:00:00.000Z"));
    // Reopened: board.py moves its file back, out of `done`.
    expect(see(read(true, null))).toBeNull();
    // A new answer to it stands.
    const again = "2026-12-11T17:00:00.000Z";
    rememberBoardSentAnswer("chief/a", sent(asked, { sentAt: again })["chief/a"]!);
    expect(see(read(true, "2026-12-11T16:00:00.000Z"))).toBe("Done");
  });

  /** Reads the Board at `at` as useAnsweredBoardData does; what was sent that still stands. */
  const readAt = (entry: BoardItem, at: string, failed: ReadonlyArray<string> = []) => {
    const data = board(entry);
    const read = { data, lastFetchedAt: at, failed };
    markBoardAnswers(boardAnswersSeenWorking(read, readBoardSentAnswers()), "seenWorking");
    releaseHandedBackAnswers(boardAnswersHandedBack(data, readBoardSentAnswers()));
    const standing = findBoardSentAnswer(readBoardSentAnswers(), "chief/a", entry);
    return standing === null ? null : boardSentMessages(standing).map(({ answer }) => answer);
  };
  const later = (minutes: number) => new Date(Date.parse(SENT_AT) + minutes * 60_000).toISOString();

  // Dec 22: a draft redone after a change request kept its question, and stayed answered for good.
  it("lets go for good once its bot worked on the ask and handed it back, never without seeing that", () => {
    const asked = item();
    const working = item({ status: "working" });
    rememberBoardSentAnswer("chief/a", sent(asked)["chief/a"]!);
    expect(readAt(asked, later(1))).toEqual(["Done"]);
    // Neither a read from before the answer nor one that failed says what its bot did since.
    expect(readAt(working, later(-1))).toEqual(["Done"]);
    expect(readAt(asked, later(2))).toEqual(["Done"]);
    expect(readAt(working, later(3))).toEqual(["Done"]);
    expect(readAt(asked, later(4))).toBeNull();
    expect(findRevisedBoardAnswer(readBoardSentAnswers(), "chief/a", asked)).toMatchObject({
      sent: { answer: "Done" },
      release: "handedBack",
    });
    expect(statusOf(withAnswersFromHere(board(asked), readBoardSentAnswers()))).toBeNull();
    // Its bot at work again doesn't bring the old answer back.
    expect(readAt(working, later(5))).toBeNull();
    expect(readAt(asked, later(6))).toBeNull();
  });

  it("keeps everything sent since the ask last asked, the newest one deciding when it asks again", () => {
    const asked = item({ options: [{ label: "Done", recommended: true }] });
    const working = { ...asked, status: "working" };
    const message = (answer: string, minutes: number) => ({
      answer,
      ...boardSentAsk(asked),
      sentAt: later(minutes),
      environmentId: "env",
      threadId: "t",
      messageId: `m${minutes}`,
    });
    // From a build that kept one message.
    rememberBoardSentAnswer("chief/a", sent(asked)["chief/a"]!);
    readAt(working, later(1));
    rememberBoardMessage("chief/a", working, message("Why this one?", 2));
    expect(readAt(asked, later(3))).toEqual(["Done", "Why this one?"]);
    rememberBoardMessage("chief/a", asked, message("Use a dash", 4));
    expect(readAt(working, later(5))).toEqual(["Done", "Why this one?", "Use a dash"]);
    // One removed from the thread's queue leaves the others, and the newest left holds.
    reviseBoardSentAnswer("chief/a", later(4), null);
    reviseBoardSentAnswer("chief/a", SENT_AT, "Done, with a dash");
    expect(readAt(working, later(6))).toEqual(["Done, with a dash", "Why this one?"]);
    expect(readBoardSentAnswers()["chief/a"]?.messageId).toBe("m2");
    expect(readAt(asked, later(7))).toBeNull();
    // It asked again, so what goes out now starts a new list.
    rememberBoardMessage("chief/a", asked, message("Yes", 8));
    expect(readAt(asked, later(9))).toEqual(["Yes"]);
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

  it("drops only the removed message from its ask, which lets go with the last (Deep Review r1 #2)", () => {
    const message = (messageId: string, minute: number) => ({
      answer: messageId,
      sentAt: `2026-12-11T15:0${minute}:00.000Z`,
      environmentId: "env",
      threadId: "t",
      messageId,
    });
    const [first, second, other] = [message("m1", 1), message("m2", 2), message("m3", 3)];
    const fingerprint = boardAnswerFingerprint(item());
    rememberBoardSentAnswer("chief/a", { ...second, earlier: [first], fingerprint });
    rememberBoardSentAnswer("chief/b", { ...other, fingerprint });
    forgetBoardSentMessage("elsewhere");
    expect(boardSentMessages(readBoardSentAnswers()["chief/a"]!)).toHaveLength(2);
    forgetBoardSentMessage("m2");
    expect(readBoardSentAnswers()["chief/a"]).toEqual({ ...first, fingerprint });
    forgetBoardSentMessage("m1");
    expect(readBoardSentAnswers()["chief/a"]).toBeUndefined();
    expect(readBoardSentAnswers()["chief/b"]).toMatchObject(other);
  });
});

describe("answers to an ask with a history", () => {
  type Turns = NonNullable<BoardItem["turns"]>;
  const at = (minutes: number) => new Date(Date.parse(SENT_AT) + minutes * 60_000).toISOString();
  const said = (text: string, minutes: number, messageId?: string): Turns[number] => ({
    at: at(minutes),
    by: "josh",
    kind: "message",
    text,
    environmentId: "env",
    threadId: "t",
    messageId,
  });
  const bot = (kind: string, minutes: number, text = ""): Turns[number] => ({
    at: at(minutes),
    by: "bot",
    kind,
    text,
  });
  const ask = (turn: "josh" | "bot", turns: Turns, overrides: Partial<BoardItem> = {}) =>
    item({ turn, turns, turnSince: null, ...overrides });
  const standing = (receipt: ReturnType<typeof sent>, entry: BoardItem) => {
    const found = findBoardSentAnswer(receipt, "chief/a", entry);
    return found === null ? null : boardSentMessages(found).map(({ answer }) => answer);
  };

  it("holds on this Mac's record only until the history has the message", () => {
    const asked = ask("josh", []);
    const receipt = sent(asked, { answer: "Use a dash", messageId: "m1" });
    // Whatever else the desk changes meanwhile, and past another device's earlier message.
    for (const entry of [
      asked,
      ask("josh", [], { details: "Checked again.", startsAt: at(60 * 24) }),
      ask("josh", [said("Earlier", -5, "m0"), bot("reply", -2, "Done.")]),
      ask("josh", [said("snooze until 9am", 1, "m0")]),
    ]) {
      expect(standing(receipt, entry)).toEqual(["Use a dash"]);
      const shown = withAnswersFromHere(board(entry), receipt)!.desks[0]!.items[0]!;
      expect(shown).toMatchObject({ status: "working", turn: "bot", turnSince: SENT_AT });
    }
    // Then the turn alone decides, both ways, whatever the desk's own status says.
    const has = said("Use a dash", 0, "m1");
    expect(standing(receipt, ask("bot", [has]))).toEqual(["Use a dash"]);
    const back = ask("josh", [has, bot("reply", 2, "Done.")], { status: "working" });
    expect(standing(receipt, back)).toBeNull();
    expect(statusOf(withAnswersFromHere(board(back), receipt))).toBeNull();
    expect(findRevisedBoardAnswer(receipt, "chief/a", back)).toBeNull();
  });

  it("matches an answer that kept no message id by its time", () => {
    const receipt = sent(item());
    expect(standing(receipt, ask("bot", [said("Older", -1, "m0")]))).toEqual(["Older", "Done"]);
    expect(standing(receipt, ask("josh", [said("Done", 0, "m1")]))).toBeNull();
  });

  it("never holds an ask its bot gave back after the answer, sent where the history can't see", () => {
    const receipt = sent(item(), { messageId: "elsewhere" });
    expect(standing(receipt, ask("josh", [bot("reply", -1, "Done.")]))).toEqual(["Done"]);
    expect(standing(receipt, ask("josh", [bot("reply", 1, "Done.")]))).toBeNull();
  });

  it("shows every message since the last handover, the one still on its way last", () => {
    const receipt = sent(item(), { answer: "And one more", sentAt: at(5), messageId: "m3" });
    const entry = ask("bot", [
      said("First round", -9, "m0"),
      bot("changed", -5),
      said("From the phone", 1, "m1"),
      bot("working", 2, "Looking"),
      said("snooze until tomorrow 9am", 3, "m2"),
    ]);
    expect(standing(receipt, entry)).toEqual(["From the phone", "And one more"]);
    expect(standing({}, entry)).toEqual(["From the phone"]);
  });

  it("names what an ask handed back with no reply had been answered, from any device", () => {
    const entry = ask("josh", [said("Blue", 0, "m1"), bot("changed", 3)]);
    expect(findRevisedBoardAnswer({}, "chief/a", entry)).toMatchObject({
      sent: { answer: "Blue", threadId: "t", messageId: "m1" },
      release: "reworded",
    });
  });

  it("leaves the release rules to asks without a history", () => {
    const entry = ask("bot", [said("Blue", 0, "m1")], { status: "working" });
    const receipt = sent(entry, { messageId: "m1" });
    const read = { data: board(entry), lastFetchedAt: at(1), failed: [] };
    expect(boardAnswersSeenWorking(read, receipt)).toEqual([]);
    expect(boardAnswersHandedBack(board({ ...entry, status: null }), receipt)).toEqual([]);
  });
});
