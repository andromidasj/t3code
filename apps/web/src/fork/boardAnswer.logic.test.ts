import { describe, expect, it } from "vite-plus/test";

import {
  boardAnswerMessage,
  boardItemAnswers,
  fallbackDestination,
  resolveBoardAnswerTarget,
  type BoardAnswerRouting,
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
    expect(boardAnswerMessage("hallway", "  Main bedroom ")).toBe("Board hallway: Main bedroom");
  });
});

describe("resolveBoardAnswerTarget", () => {
  const environments = [
    { environmentId: "env-dev", label: "dev" },
    { environmentId: "env-bots", label: "Bots" },
  ];
  const drommy = { environmentId: "env-bots", id: "p-drommy", title: "Drommy", archivedAt: null };
  const fallback = fallbackDestination(environments, [drommy]);
  const routing: BoardAnswerRouting = {
    override: null,
    itemThread: null,
    deskThread: null,
    deskLiveThread: null,
    fallback,
  };

  it("prefers this Mac's pick, then the item's thread, then the desk's threads, then Drommy", () => {
    const pick = { kind: "thread", environmentId: "env-dev", threadId: "picked" } as const;
    const item = "t3-thread://v2/env-bots/mcp%3Aabc";
    const desk = "t3-thread://v2/env-bots/desk";
    const live = { environmentId: "env-bots", threadId: "live" };
    expect(resolveBoardAnswerTarget({ ...routing, override: pick, itemThread: item })).toBe(pick);
    expect(resolveBoardAnswerTarget({ ...routing, itemThread: item, deskThread: desk })).toEqual({
      kind: "thread",
      environmentId: "env-bots",
      threadId: "mcp:abc",
    });
    expect(
      resolveBoardAnswerTarget({ ...routing, deskThread: desk, deskLiveThread: live }),
    ).toMatchObject({ threadId: "desk" });
    expect(resolveBoardAnswerTarget({ ...routing, deskLiveThread: live })).toMatchObject({
      threadId: "live",
    });
    expect(resolveBoardAnswerTarget(routing)).toEqual({
      kind: "new",
      environmentId: "env-bots",
      projectId: "p-drommy",
      projectTitle: "Drommy",
    });
  });

  it("never falls back past a broken link, and has no Drommy on another machine", () => {
    expect(resolveBoardAnswerTarget({ ...routing, itemThread: "https://example.com" })).toEqual({
      kind: "bad-link",
    });
    const elsewhere = { ...drommy, environmentId: "env-dev" };
    expect(fallbackDestination(environments, [elsewhere])).toBeNull();
  });
});
