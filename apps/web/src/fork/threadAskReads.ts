import { createEnvironmentCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  executeConnectedEnvironmentHttpRequest,
  withOrchestrationProtocolHeader,
} from "@t3tools/client-runtime/state/environmentHttpAuth";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2RunStatus,
  OrchestrationV2ThreadProjection,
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

const UNSTARTED: ReadonlySet<OrchestrationV2RunStatus> = new Set([
  "preparing",
  "queued",
  "starting",
]);

type Sent = Pick<
  OrchestrationV2ConversationMessage,
  "createdBy" | "senderThreadId" | "linkedSender" | "scheduledTaskId"
>;

const isFromUser = (message: Sent) =>
  message.createdBy === "user" &&
  message.senderThreadId === undefined &&
  message.linkedSender === undefined &&
  message.scheduledTaskId === undefined;

/** The ids a server gives the messages its workflows send, which name no sender. */
const WORKFLOW_MESSAGE = "workflow:";

/** AskLogEntry's `askedFrom`; undefined for a wake, which goes on with the work the thread has. */
function askedFrom(
  threadId: string,
  message: Sent & Pick<OrchestrationV2ConversationMessage, "id">,
): string | null | undefined {
  if (message.linkedSender !== undefined || message.scheduledTaskId !== undefined) return null;
  if (message.id.startsWith(WORKFLOW_MESSAGE)) return null;
  if (message.senderThreadId === undefined) return message.createdBy === "user" ? null : undefined;
  return message.senderThreadId === threadId ? undefined : message.senderThreadId;
}

/** The ids a server gives the messages of a thread that moved to it. */
const isMovedId = (threadId: string, messageId: string) =>
  messageId.startsWith(`${threadId}:`) && /^\d{6,}$/u.test(messageId.slice(threadId.length + 1));

// The server's own words, as an ordinary Stop can lack its provider's turn too.
const NEVER_STARTED = "Run interrupted before provider start";

/**
 * The page's messages of this thread, oldest first; a fork's inherited ones are its source's. One
 * its bot never read, as Stop came first, says nothing.
 */
export function askLogFromItems(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "visibility" | "item">>,
): readonly AskLogEntry[] {
  const unread = new Set<string | undefined>();
  const newestOfRun = new Map<string | null, string>();
  for (const { item } of items) {
    if (item.type === "user_message") {
      newestOfRun.set(item.runId, item.messageId);
      if (item.status === "cancelled") unread.add(item.messageId);
    }
    if (item.type === "run_interrupt_result" && item.message === NEVER_STARTED) {
      unread.add(newestOfRun.get(item.runId));
    }
  }
  return items.flatMap(({ visibility, item }) => {
    if (visibility === "inherited") return [];
    if (item.type !== "user_message" && item.type !== "assistant_message") return [];
    if (unread.has(item.messageId)) return [];
    // A message still being written is read again once it is whole.
    if (item.type === "assistant_message" && item.streaming) return [];
    return [
      askLogEntry({
        messageId: item.messageId,
        role: item.type === "user_message" ? "user" : "assistant",
        text: item.text,
        at: DateTime.toEpochMillis(item.startedAt ?? item.updatedAt),
        fromUser: item.type === "user_message" && isFromUser(item),
        moved: isMovedId(item.threadId, item.messageId),
        askedFrom:
          item.type === "user_message"
            ? askedFrom(item.threadId, { ...item, id: item.messageId })
            : undefined,
      }),
    ];
  });
}

/**
 * The user's messages waiting for the running turn to end, which have no place in it yet. The
 * window also holds older prompts it left the items of out, and ones taken back before they ran.
 */
export function queuedAskLog(
  projection: Pick<OrchestrationV2ThreadProjection, "messages" | "runs" | "visibleTurnItems">,
): readonly AskLogEntry[] {
  const placed = new Set(
    projection.visibleTurnItems.flatMap(({ item }) =>
      item.type === "user_message" ? [String(item.messageId)] : [],
    ),
  );
  const waiting = new Set(
    projection.runs.flatMap((run) =>
      run.startedAt === null && UNSTARTED.has(run.status) ? [String(run.userMessageId)] : [],
    ),
  );
  return projection.messages.flatMap((message) =>
    message.role !== "user" ||
    placed.has(message.id) ||
    !waiting.has(message.id) ||
    !isFromUser(message)
      ? []
      : [
          {
            ...askLogEntry({
              messageId: message.id,
              role: "user",
              text: message.text,
              at: DateTime.toEpochMillis(message.createdAt),
              fromUser: true,
            }),
            queued: true,
          },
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
  const queued = queuedAskLog(projection);
  const placed = known?.filter((entry) => entry.queued === undefined) ?? null;
  let log = askLogFromItems(projection.visibleTurnItems);
  let cursor = newest.value.hasMoreHistory ? newest.value.historyCursor : null;
  for (;;) {
    const joined = placed === null ? null : joinAskLog(placed, log);
    if (joined !== null) return joined.concat(queued);
    if (cursor === null) return log.concat(queued);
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
