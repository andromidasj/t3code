import { describe, expect, it } from "vite-plus/test";

import {
  boardAnswerFingerprint,
  boardAnswerMessage,
  boardItemAnswers,
  findBoardSentAnswer,
  recordBoardSentAnswer,
  resolveBoardAnswerTarget,
  type BoardSentAnswer,
} from "./boardAnswer.logic";

describe("boardItemAnswers", () => {
  it("offers the item's options, else Done / Snooze / Can't on a do item", () => {
    const options = [{ label: "Main bedroom", recommended: true }];
    expect(boardItemAnswers({ type: "decide", options })).toBe(options);
    expect(boardItemAnswers({ type: "do", options: [] }).map((option) => option.label)).toEqual([
      "Done",
      "Snooze",
      "Can't",
    ]);
    expect(boardItemAnswers({ type: "send", options: [] })).toEqual([]);
  });
});

describe("resolveBoardAnswerTarget", () => {
  const environments = [
    { environmentId: "env-dev", label: "dev" },
    { environmentId: "env-bots", label: "Bots" },
  ];
  const drommy = { environmentId: "env-bots", id: "p-drommy", title: "Drommy", archivedAt: null };

  it("sends to the item's own thread and never falls back past a broken link", () => {
    expect(resolveBoardAnswerTarget("t3-thread://v2/env-dev/t-1", environments, [drommy])).toEqual({
      kind: "thread",
      environmentId: "env-dev",
      threadId: "t-1",
    });
    expect(
      resolveBoardAnswerTarget("t3-thread://v2/env-bots/mcp%3Aabc", environments, [drommy]),
    ).toEqual({ kind: "thread", environmentId: "env-bots", threadId: "mcp:abc" });
    expect(resolveBoardAnswerTarget("https://example.com", environments, [drommy])).toEqual({
      kind: "bad-link",
    });
  });

  it("starts a thread in Drommy on bots only, skipping archived and other machines' copies", () => {
    const elsewhere = { ...drommy, environmentId: "env-dev", id: "p-dev" };
    const archived = { ...drommy, id: "p-old", archivedAt: "2026-12-01T00:00:00Z" };
    expect(resolveBoardAnswerTarget(null, environments, [elsewhere, archived, drommy])).toEqual({
      kind: "new",
      environmentId: "env-bots",
      projectId: "p-drommy",
    });
    expect(resolveBoardAnswerTarget(null, environments, [elsewhere, archived])).toEqual({
      kind: "no-fallback",
    });
  });
});

describe("sent answers", () => {
  const item = { ask: "Pick a spot", summary: "It reads warm.", options: [] };
  const entry = (sentAt: string): BoardSentAnswer => ({
    answer: "Done",
    fingerprint: boardAnswerFingerprint(item),
    sentAt,
    environmentId: "env-bots",
    threadId: "t-1",
  });

  it("stays sent until the bot rewrites the item", () => {
    const sent = recordBoardSentAnswer({}, "chief/a", entry("2026-12-11T09:00:00Z"));
    expect(findBoardSentAnswer(sent, "chief/a", item)?.answer).toBe("Done");
    expect(findBoardSentAnswer(sent, "chief/a", { ...item, summary: "New facts." })).toBeNull();
    expect(boardAnswerMessage("hallway", "  Main bedroom ")).toBe("Board hallway: Main bedroom");
  });
});
