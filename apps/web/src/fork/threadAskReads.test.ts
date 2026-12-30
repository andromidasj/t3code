import { expect, it } from "vite-plus/test";

import { askLogFromItems, queuedAskLog } from "./threadAskReads";
import { worksFor } from "./threadAsks.logic";

it("counts only what still waits in the queue as said", () => {
  type Projection = Parameters<typeof queuedAskLog>[0];
  const message = (id: string) => ({
    id,
    role: "user",
    createdBy: "user",
    text: "Yes (ask:ship)",
    createdAt: 0,
  });
  const run = (userMessageId: string, status: string, startedAt: number | null) => ({
    userMessageId,
    status,
    startedAt,
  });
  const projection = {
    messages: ["old", "taken-back", "waiting", "placed"].map(message),
    // The window can leave out an old prompt's item and still hold its message.
    runs: [
      run("old", "running", 1),
      run("taken-back", "cancelled", null),
      run("waiting", "queued", null),
      run("placed", "starting", null),
    ],
    visibleTurnItems: [{ item: { type: "user_message", messageId: "placed" } }],
  } as unknown as Projection;
  expect(queuedAskLog(projection).map(({ messageId }) => messageId)).toEqual(["waiting"]);
});

it("knows whose message a thread works on, through its own wakes", () => {
  const items = (...sent: readonly object[]) =>
    sent.map((from, index) => ({
      visibility: "local",
      item: {
        type: "user_message",
        messageId: `m${index}`,
        runId: `r${index}`,
        threadId: "lane",
        createdBy: "agent",
        text: "Go on",
        status: "completed",
        startedAt: null,
        updatedAt: 0,
        ...from,
      },
    })) as unknown as Parameters<typeof askLogFromItems>[0];
  const of = (...sent: readonly object[]) => worksFor(askLogFromItems(items(...sent)));
  const desk = { senderThreadId: "desk" };
  expect(of(desk)).toBe("desk");
  expect(of(desk, {}, { senderThreadId: "lane" })).toBe("desk");
  expect(of(desk, { senderThreadId: "other" })).toBe("other");
  expect(of(desk, { createdBy: "user" })).toBeNull();
  expect(of(desk, { scheduledTaskId: "nightly" })).toBeNull();
  expect(of(desk, { ...desk, linkedSender: {} })).toBeNull();
  expect(of(desk, { createdBy: "system" })).toBe("desk");
  expect(of(desk, { createdBy: "system", messageId: "workflow:3f" })).toBeNull();
  expect(of({})).toBeNull();
});

it("reopens an ask whose answer Stop dropped before the bot read it, not one the bot was working on", () => {
  const said = (messageId: string, status: string) => ({
    visibility: "local",
    item: {
      type: "user_message",
      messageId,
      runId: "r1",
      threadId: "t1",
      createdBy: "user",
      text: "Yes (ask:ship)",
      status,
      startedAt: null,
      updatedAt: 0,
    },
  });
  const stop = (message: string) => ({
    item: { type: "run_interrupt_result", runId: "r1", message },
  });
  const items = [said("read", "completed"), said("dropped", "cancelled")];
  const early = [...items, said("unstarted", "completed")];
  const read = (message: string) =>
    askLogFromItems([...early, stop(message)] as unknown as Parameters<
      typeof askLogFromItems
    >[0]).map(({ messageId }) => messageId);
  expect(read("Run interrupted before provider start")).toEqual(["read"]);
  expect(read("Stopped by the user")).toEqual(["read", "unstarted"]);
});
