import { EnvironmentId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { describe, expect, it } from "vite-plus/test";

import {
  boardAnswerChoices,
  boardAnswerMessage,
  boardItemAnswers,
  boardLinkThreadIds,
  fallbackDestination,
  isAskThreadGone,
  readableBoardAnswer,
  resolveBoardAnswerTarget,
  type BoardAnswerRouting,
} from "./boardAnswer.logic";

it("reads an answer's quotes as their words and comments, not as links", () => {
  const quote = (text: string, comment?: string) =>
    serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("bots"),
      threadId: ThreadId.make("desk"),
      messageId: MessageId.make("board-ask:bots/studio/budget"),
      text,
      ...(comment === undefined ? {} : { comment }),
      start: 0,
      end: text.length,
      prefix: "",
      suffix: "",
    });
  expect(readableBoardAnswer("Use the maximum")).toBe("Use the maximum");
  expect(
    readableBoardAnswer(`${quote("the [largest] request", "why\nthis?")} and ${quote("limit")} ok`),
  ).toBe("“the [largest] request” (why this?) and “limit” ok");
});

it("reads an answer's images as [image] and its other attachments and links by name", () => {
  const answer = [
    "short flow: sign in does nothing",
    "![image.png](t3-context://v1/image/image_a) then ![](t3-context://v1/image/image_b)",
    "see [notes.md](t3-context://v1/file/file_a), [Terminal 1 lines 3-4](t3-context://v1/terminal/t_a),",
    "[<Button>](t3-context://v1/element/e_a), [Old title](t3-context://v1/thread/th_a) and [Login.tsx](apps/web/src/Login.tsx) ok",
  ].join("\n");
  expect(readableBoardAnswer(answer)).toBe(
    [
      "short flow: sign in does nothing",
      "[image] then [image]",
      "see notes.md, Terminal 1 lines 3-4,",
      "<Button>, Old title and Login.tsx ok",
    ].join("\n"),
  );
});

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
    deskProject: null,
    deskLiveThread: null,
    fallback,
  };

  it("prefers this Mac's pick, then the item's thread, then the desk's, its project, then Drommy", () => {
    const pick = { kind: "thread", environmentId: "env-dev", threadId: "picked" } as const;
    const item = "t3-thread://v2/env-bots/mcp%3Aabc";
    const desk = "t3-thread://v2/env-bots/desk";
    const live = { environmentId: "env-bots", threadId: "live" };
    const homelab = {
      kind: "new",
      environmentId: "env-bots",
      projectId: "p-homelab",
      projectTitle: "Homelab",
    } as const;
    const all = { ...routing, deskProject: homelab, deskLiveThread: live };
    expect(resolveBoardAnswerTarget({ ...all, override: pick, itemThread: item })).toBe(pick);
    expect(resolveBoardAnswerTarget({ ...all, itemThread: item, deskThread: desk })).toEqual({
      kind: "thread",
      environmentId: "env-bots",
      threadId: "mcp:abc",
    });
    expect(resolveBoardAnswerTarget({ ...all, deskThread: desk })).toMatchObject({
      threadId: "desk",
    });
    // A hub desk names no thread: its project's latest or pinned thread is no place to answer.
    expect(resolveBoardAnswerTarget(all)).toBe(homelab);
    expect(resolveBoardAnswerTarget({ ...routing, deskLiveThread: live })).toEqual({
      kind: "new",
      environmentId: "env-bots",
      projectId: "p-drommy",
      projectTitle: "Drommy",
    });
  });

  describe("with threads looked up", () => {
    const project = {
      kind: "new",
      environmentId: "env-bots",
      projectId: "p-studio",
      projectTitle: "Studio",
    } as const;
    const threads = (...ids: ReadonlyArray<string>): BoardAnswerRouting => ({
      ...routing,
      deskProject: project,
      findThread: (ref) => boardLinkThreadIds(ref.threadId).find((id) => ids.includes(id)) ?? null,
    });

    it("starts a new thread in the desk once the item's thread is gone", () => {
      const item = "t3-thread://v2/env-bots/old";
      const desk = "t3-thread://v2/env-bots/desk";
      expect(resolveBoardAnswerTarget({ ...threads(), itemThread: item })).toBe(project);
      expect(
        resolveBoardAnswerTarget({ ...threads("desk"), itemThread: item, deskThread: desk }),
      ).toMatchObject({ kind: "thread", threadId: "desk" });
      expect(resolveBoardAnswerTarget({ ...threads("old"), itemThread: item })).toMatchObject({
        kind: "thread",
        threadId: "old",
      });
      expect(boardAnswerChoices({ ...threads(), itemThread: item }, [], [])).toEqual([
        expect.objectContaining({ role: "fallback" }),
      ]);
    });

    it("passes over a pick whose thread is gone", () => {
      const override = { kind: "thread", environmentId: "env-bots", threadId: "picked" } as const;
      expect(resolveBoardAnswerTarget({ ...threads(), override })).toBe(project);
      expect(resolveBoardAnswerTarget({ ...threads("picked"), override })).toBe(override);
    });

    it("needs a new choice once the picked thread is gone, though the item's own is there", () => {
      const itemThread = "t3-thread://v2/env-bots/old";
      const override = { kind: "thread", environmentId: "env-bots", threadId: "picked" } as const;
      expect(isAskThreadGone({ ...threads("old"), itemThread, override })).toBe(true);
      expect(isAskThreadGone({ ...threads("old", "picked"), itemThread, override })).toBe(false);
      expect(isAskThreadGone({ ...threads("old"), itemThread })).toBe(false);
    });

    it("keeps the item's thread while its machine can't say whether it is there", () => {
      const itemThread = "t3-thread://v2/env-bots/old";
      const unknown = { ...threads(), itemThread, findThread: () => undefined };
      expect(resolveBoardAnswerTarget(unknown)).toMatchObject({ kind: "thread", threadId: "old" });
    });

    it("finds a thread whose own id holds an escape", () => {
      const id = "thread:project:mcp%3Aabc:def";
      const itemThread = `t3-thread://v2/env-bots/${id}`;
      expect(resolveBoardAnswerTarget({ ...threads(id), itemThread })).toMatchObject({
        kind: "thread",
        threadId: id,
      });
      expect(
        resolveBoardAnswerTarget({
          ...threads("mcp:abc"),
          itemThread: "t3-thread://v2/env-bots/mcp%3Aabc",
        }),
      ).toMatchObject({ kind: "thread", threadId: "mcp:abc" });
    });
  });

  it("never falls back past a broken link, and has no Drommy on another machine", () => {
    expect(resolveBoardAnswerTarget({ ...routing, itemThread: "https://example.com" })).toEqual({
      kind: "bad-link",
    });
    const elsewhere = { ...drommy, environmentId: "env-dev" };
    expect(fallbackDestination(environments, [elsewhere])).toBeNull();
  });

  it("falls back to Drommy only for a desk read from that machine, or from none known", () => {
    expect(fallbackDestination(environments, [drommy], "env-dev")).toBeNull();
    expect(fallbackDestination(environments, [drommy], "env-bots")).toEqual(fallback);
    expect(fallbackDestination(environments, [drommy], undefined)).toEqual(fallback);
  });
});

describe("boardAnswerChoices", () => {
  it("lists the item's places, then pinned threads, then recent ones, each once", () => {
    const project = { environmentId: "env", id: "p", title: "MaxRewards", archivedAt: null };
    const thread = (id: string, updatedAt: string, pinnedAt: string | null = null) => ({
      environmentId: EnvironmentId.make("env"),
      id: ThreadId.make(id),
      projectId: ProjectId.make("p"),
      archivedAt: null,
      deletedAt: null,
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make(id),
      },
      pinnedAt,
      updatedAt,
    });
    const threads = [
      thread("old", "2026-12-01T00:00:00Z"),
      thread("main", "2026-12-11T09:00:00Z", "2026-12-02T00:00:00Z"),
      thread("pin-new", "2026-12-03T00:00:00Z", "2026-12-10T00:00:00Z"),
      thread("pin-old", "2026-12-04T00:00:00Z", "2026-12-05T00:00:00Z"),
      thread("fresh", "2026-12-11T12:00:00Z"),
      { ...thread("gone", "2026-12-11T13:00:00Z"), archivedAt: "2026-12-11T13:00:00Z" },
    ];
    const routing: BoardAnswerRouting = {
      override: null,
      itemThread: "t3-thread://v2/env/main",
      deskThread: null,
      deskProject: null,
      deskLiveThread: null,
      fallback: null,
    };
    const choices = boardAnswerChoices(routing, [project], threads);
    expect(choices.map((choice) => [choice.role, choice.key])).toEqual([
      ["item", "thread:env/main"],
      ["project", "new:env/p"],
      ["pinned", "thread:env/pin-new"],
      ["pinned", "thread:env/pin-old"],
      ["recent", "thread:env/fresh"],
      ["recent", "thread:env/old"],
    ]);
    expect(choices[2]?.projectId).toBe("p");
  });

  it("offers a desk's latest thread only as a choice, not as its main thread", () => {
    const routing: BoardAnswerRouting = {
      override: null,
      itemThread: null,
      deskThread: null,
      deskProject: null,
      deskLiveThread: { environmentId: "env", threadId: "busy" },
      fallback: null,
    };
    expect(boardAnswerChoices(routing, [], []).map((choice) => [choice.role, choice.key])).toEqual([
      ["deskLatest", "thread:env/busy"],
    ]);
  });
});
