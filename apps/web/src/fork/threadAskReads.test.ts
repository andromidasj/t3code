import { expect, it } from "vite-plus/test";

import { queuedAskLog } from "./threadAskReads";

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
