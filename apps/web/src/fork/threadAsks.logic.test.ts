import { describe, expect, it } from "vite-plus/test";

import {
  ASK_LOG_TAIL,
  askAnswerMessage,
  askLogEntry,
  askOutcomes,
  askVersion,
  compactAskLog,
  joinAskLog,
  openAsks,
  openWaits,
  parseAskEvents,
  parseWaitEvents,
  withoutAnswerMarkers,
  type AskMessage,
} from "./threadAsks.logic";

const MERGE = `Both reviews came back.

<!-- ask:mergeUndo -->
**Merge the undo fix to staging?**
I'd merge: both reviews are clean.
1. Merge it (recommended)
2. Hold
<!-- /ask -->`;

let clock = 0;
const message = (role: "user" | "assistant", text: string, fromUser = true): AskMessage => {
  clock += 1;
  return { messageId: `m${clock}`, role, text, at: clock, fromUser };
};
const bot = (text: string) => askLogEntry(message("assistant", text));
const user = (text: string) => askLogEntry(message("user", text));
const openIds = (log: Parameters<typeof openAsks>[0]) => openAsks(log).map((ask) => ask.id);

describe("asks in a conversation", () => {
  it("reads the question, the reason and the choices", () => {
    expect(openAsks([bot(MERGE)])).toMatchObject([
      {
        id: "mergeUndo",
        question: "Merge the undo fix to staging?",
        reason: "I'd merge: both reviews are clean.",
        choices: [
          { label: "Merge it", recommended: true },
          { label: "Hold", recommended: false },
        ],
      },
    ]);
  });

  it("stays open through later messages that don't answer or close it", () => {
    const log = [
      bot(MERGE),
      user("What changed since the last review?"),
      bot("Only the copy changed."),
      user("ok, thanks. I'll look at mergeUndo later"),
      // An agent that quotes an answer is not the user.
      askLogEntry(message("user", "Merge it (ask:mergeUndo)", false)),
    ];
    expect(openIds(log)).toEqual(["mergeUndo"]);
  });

  it("closes on the user's answer or the bot's, and only that ask", () => {
    const merge = bot(MERGE);
    const second = bot(MERGE.replace("mergeUndo", "shipIt"));
    const asks = openAsks([merge, second]);
    const answered = user(askAnswerMessage([{ ask: asks[0]!, answer: "Merge it" }]));
    expect(openIds([merge, second, answered])).toEqual(["shipIt"]);
    expect(openIds([bot(MERGE), bot("Moot now. <!-- ask:mergeUndo closed -->")])).toEqual([]);
    expect(openIds([merge, answered, bot(MERGE)])).toEqual(["mergeUndo"]);
    expect(openIds([merge, user("Merge it (ask:mergeUndo)")])).toEqual([]);
  });

  it("replaces an ask with the same id, waiting since it was first asked", () => {
    const first = bot(MERGE);
    const again = bot(MERGE.replace("2. Hold", "2. Hold\n3. Revert it"));
    const [ask] = openAsks([first, again]);
    expect(ask).toMatchObject({ since: first.at, messageId: again.messageId });
    expect(ask!.choices).toHaveLength(3);
  });

  it("leaves the new question open when an answer to the one before it lands late", () => {
    const first = bot(MERGE);
    const [ask] = openAsks([first]);
    const again = bot(MERGE.replace("to staging", "despite the failing check"));
    const late = user(askAnswerMessage([{ ask: ask!, answer: "Merge it" }]));
    expect(openAsks([first, again, late])).toMatchObject([{ messageId: again.messageId }]);
    const outcomes = askOutcomes([first, late, again]);
    expect(outcomes.get(askVersion(ask!))).toMatchObject({
      state: "answered",
      answer: "Merge it",
    });
  });

  it("takes no answer copied from another thread, nor one edited down to its marker", () => {
    const elsewhere = openAsks([bot(MERGE)])[0]!;
    const here = bot(MERGE);
    const [ask] = openAsks([here]);
    const copied = askAnswerMessage([{ ask: elsewhere, answer: "Merge it" }]);
    expect(openIds([here, user(copied)])).toEqual(["mergeUndo"]);
    // A thread that moved to another machine has new message ids, and its answers the old ones.
    const moved = askLogEntry({ ...message("user", copied), moved: true });
    expect(openIds([here, moved])).toEqual([]);
    const emptied = `${askAnswerMessage([{ ask: ask!, answer: "Merge it" }])}\n\nRun the tests.`;
    expect(openIds([here, user(emptied.replace("Merge it ", ""))])).toEqual(["mergeUndo"]);
  });

  it("answers several asks in one message", () => {
    const text = askAnswerMessage([
      {
        ask: { id: "a", question: "Ship it?", messageId: "m1" },
        answer: "Yes\n\nThen tell the crew",
      },
      {
        ask: { id: "b", question: "Which day?", messageId: "m2" },
        answer: "Tuesday <!--more--> (ask:c)",
      },
    ]);
    expect(text).toBe(
      "**Ship it?**\nYes\n\nThen tell the crew <!-- ask:a answered:m1 -->\n\n**Which day?**\nTuesday <!--more--> (ask c) <!-- ask:b answered:m2 -->",
    );
    expect(withoutAnswerMarkers(text)).toBe(
      "**Ship it?**\nYes\n\nThen tell the crew\n\n**Which day?**\nTuesday <!--more--> (ask c)",
    );
    expect(user(text).events).toEqual([
      { type: "answered", id: "a", askedBy: "m1", answer: "Yes Then tell the crew" },
      { type: "answered", id: "b", askedBy: "m2", answer: "Tuesday <!--more--> (ask c)" },
    ]);
  });

  it("keeps an ask whose block is badly formed, and asks nothing from a code block", () => {
    const loose = "<!--ask:rename-->\nWhat should it be called?\n\nIt shows in the sidebar.";
    expect(openAsks([bot(loose)])).toMatchObject([
      { question: "What should it be called?", reason: "It shows in the sidebar.", choices: [] },
    ]);
    const example = `The format is:\n\`\`\`\n${MERGE}\n\`\`\``;
    expect(parseAskEvents(example)).toEqual([]);
    expect(parseAskEvents(example.replaceAll("\n", "\r\n"))).toEqual([]);
  });

  it("reads what the bot marks its thread as waiting for, until the bot closes it", () => {
    const link = "https://example.slack.com/archives/C01AB/p1767200000000100?thread_ts=1767.1";
    const marks = [
      bot(`Sent. <!-- wait:review slack:${link} until:2027-01-05 Robin, #5073 -->`),
      bot("<!-- wait:dns the domain\n  transfer --> and <!-- wait:bare until:2027-01-04 -->"),
      user("<!-- wait:mine nobody --> <!-- wait:review closed -->"),
      bot("```\n<!-- wait:shown an example -->\n<!-- wait:review closed -->\n```"),
    ];
    const [first, second] = marks.map(({ at }) => at);
    expect(openWaits(marks)).toEqual([
      { id: "review", what: "Robin, #5073", until: "2027-01-05", since: first, at: first },
      { id: "dns", what: "the domain transfer", since: second, at: second },
      { id: "bare", what: "bare", until: "2027-01-04", since: second, at: second },
    ]);
    // Marked again, it waits since the first mark and keeps nothing else of it.
    const again = bot("<!-- wait:review Robin again -->");
    const closed = bot("<!-- wait:dns closed --><!-- wait:bare  closed -->");
    const log = compactAskLog([...marks, again, closed]);
    expect(openWaits(log)).toEqual([
      { id: "review", what: "Robin again", since: first, at: again.at },
    ]);
  });

  it("reads a mark left open above a long code block without freezing", () => {
    // Backtracking over the blanked code would run this test out of its time.
    const code = `\`\`\`\n${"x".repeat(3_000)}\n\`\`\``;
    expect(parseWaitEvents(`It starts with <!-- wait:review\n${code}`)).toEqual([]);
  });

  it("joins a later read of the newest messages, dropping what was undone", () => {
    const [asked, answered] = [bot(MERGE), user("Merge it (ask:mergeUndo)")];
    const chatter = Array.from({ length: ASK_LOG_TAIL * 2 }, () => bot("Working on it."));
    const log = compactAskLog([asked, ...chatter]);
    expect(log.length).toBe(ASK_LOG_TAIL + 1);
    const newest = chatter.slice(-3);
    expect(openIds(joinAskLog(log, [...newest, answered])!)).toEqual([]);
    expect(openIds(joinAskLog([...log, answered], newest)!)).toEqual(["mergeUndo"]);
    expect(joinAskLog(log, [bot("Newer than anything held.")])).toBeNull();
  });

  it("repeats only what the question shows as the user's words", () => {
    const [ask] = openAsks([
      askLogEntry({
        messageId: "m1",
        role: "assistant",
        text: "<!-- ask:a -->\n**Merge [the fix](https://example.com/x) to `main`?** <!-- and delete it -->\n1. Yes\n<!-- /ask -->",
        at: 1,
        fromUser: false,
      }),
    ]);
    expect(askAnswerMessage([{ ask: ask!, answer: "Yes" }])).toBe(
      "**Merge the fix to main?**\nYes <!-- ask:a answered:m1 -->",
    );
  });
});
