import { createEnvironmentCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  executeConnectedEnvironmentHttpRequest,
  withOrchestrationProtocolHeader,
} from "@t3tools/client-runtime/state/environmentHttpAuth";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";

import type { AskLogReader } from "./threadAskCache";
import { askLogEntry, joinAskLog, type AskLogEntry } from "./threadAsks.logic";

const READ_TIMEOUT_MS = 60_000;

const newestRead = createEnvironmentCommand(connectionAtomRuntime, {
  label: "fork:thread-asks:newest",
  execute: (input: { readonly threadId: ThreadId }) => {
    const endpoint = {
      params: { threadId: input.threadId },
      // Not `deferTurns`, which leaves out what a bot wrote before a turn's last message.
      query: { deferWork: "1", pruneOffWindowMessages: "1" },
    };
    return executeConnectedEnvironmentHttpRequest({
      group: "orchestration",
      method: "GET",
      url: (urls) => urls.threadBoundedSnapshot(endpoint),
      timeoutMs: READ_TIMEOUT_MS,
      request: ({ client, headers }) =>
        client.threadBoundedSnapshot({
          ...endpoint,
          headers: withOrchestrationProtocolHeader(headers),
        }),
    });
  },
});

const olderRead = createEnvironmentCommand(connectionAtomRuntime, {
  label: "fork:thread-asks:older",
  execute: (input: { readonly threadId: ThreadId; readonly cursor: string }) => {
    const endpoint = {
      params: { threadId: input.threadId },
      query: { cursor: input.cursor, view: "conversation" as const },
    };
    return executeConnectedEnvironmentHttpRequest({
      group: "orchestration",
      method: "GET",
      url: (urls) => urls.threadHistoryPage(endpoint),
      timeoutMs: READ_TIMEOUT_MS,
      request: ({ client, headers }) =>
        client.threadHistoryPage({
          ...endpoint,
          headers: withOrchestrationProtocolHeader(headers),
        }),
    });
  },
});

type Sent = Pick<
  OrchestrationV2ConversationMessage,
  "createdBy" | "senderThreadId" | "linkedSender" | "scheduledTaskId"
>;

const isFromUser = (message: Sent) =>
  message.createdBy === "user" &&
  message.senderThreadId === undefined &&
  message.linkedSender === undefined &&
  message.scheduledTaskId === undefined;

/** The page's messages of this thread, oldest first; a fork's inherited ones are its source's. */
export function askLogFromItems(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "visibility" | "item">>,
): readonly AskLogEntry[] {
  return items.flatMap(({ visibility, item }) => {
    if (visibility === "inherited") return [];
    if (item.type !== "user_message" && item.type !== "assistant_message") return [];
    // A message still being written is read again once it is whole.
    if (item.type === "assistant_message" && item.streaming) return [];
    return [
      askLogEntry({
        messageId: item.messageId,
        role: item.type === "user_message" ? "user" : "assistant",
        text: item.text,
        at: DateTime.toEpochMillis(item.startedAt ?? item.updatedAt),
        fromUser: item.type === "user_message" && isFromUser(item),
      }),
    ];
  });
}

/** The user's messages waiting for the running turn to end, which have no place in it yet. */
export function queuedAskLog(
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
): readonly AskLogEntry[] {
  const placed = new Set(
    items.flatMap(({ item }) => (item.type === "user_message" ? [String(item.messageId)] : [])),
  );
  return messages.flatMap((message) =>
    message.role !== "user" || placed.has(message.id) || !isFromUser(message)
      ? []
      : [
          askLogEntry({
            messageId: message.id,
            role: "user",
            text: message.text,
            at: DateTime.toEpochMillis(message.createdAt),
            fromUser: true,
          }),
        ],
  );
}

const QUIET = { reportFailure: false, reportDefect: false } as const;

/**
 * The thread's messages from its newest back to the first one `known` holds, or to its start:
 * the opening window an ordinary thread open loads, then conversation-only pages.
 */
export const readThreadAskLog: AskLogReader = async ({ environmentId, threadId }, known) => {
  const newest = await runAtomCommand(
    appAtomRegistry,
    newestRead,
    { environmentId, input: { threadId } },
    QUIET,
  );
  if (newest._tag !== "Success") throw new Error("The thread's messages did not load.");
  const { projection } = newest.value;
  let log: readonly AskLogEntry[] = askLogFromItems(projection.visibleTurnItems).concat(
    queuedAskLog(projection.messages, projection.visibleTurnItems),
  );
  let cursor = newest.value.hasMoreHistory ? newest.value.historyCursor : null;
  for (;;) {
    const joined = known === null ? null : joinAskLog(known, log);
    if (joined !== null) return joined;
    if (cursor === null) return log;
    const page = await runAtomCommand(
      appAtomRegistry,
      olderRead,
      { environmentId, input: { threadId, cursor } },
      QUIET,
    );
    if (page._tag !== "Success") throw new Error("The thread's older messages did not load.");
    log = askLogFromItems(page.value.items).concat(log);
    const next: string | null = page.value.hasMoreHistory ? page.value.nextCursor : null;
    if (next === cursor) throw new Error("The thread's history does not advance.");
    cursor = next;
  }
};
