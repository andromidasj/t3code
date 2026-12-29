import { useGT } from "gt-react";
import { ListTodoIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { useEnvironments } from "~/state/environments";

import { deskAsksRead } from "./board.logic";
import type { BoardDesk } from "./boardData";
import { FOCUS_ARTICLE_CLASS } from "./FocusCard";
import { FocusBurst } from "./FocusReward";
import { FocusSentLine, FocusUndoButton } from "./FocusTray";
import { useFocusStore } from "./focusView";
import { inboxClosedDay, inboxTabCount, isClosedAsk } from "./inbox.logic";
import { InboxGroup } from "./InboxListRow";
import { InboxBoardFailed, InboxTabEmpty, InboxThreadRow } from "./InboxPage";
import { InboxZero } from "./InboxZero";
import { focusClearedToday, type FocusModel } from "./useFocus";
import { useOpenThread } from "./useInbox";

/**
 * Past the last decision: replies to read first, else first light. Either way says how much can
 * wait, and opens it. A Board that couldn't be read says so here instead of calling it done.
 */
export function FocusEnd(props: {
  readonly focus: FocusModel;
  readonly desks: ReadonlyArray<BoardDesk>;
  readonly onConnect: () => void;
  readonly onWait: () => void;
}) {
  const gt = useGT();
  const { focus, desks } = props;
  const { all, board, replies, wait } = focus;
  const { environments } = useEnvironments();
  const openThread = useOpenThread();
  const machineOf = (environmentId: string) =>
    environments.find((entry) => entry.environmentId === environmentId)?.label ?? "";
  const failed = board.failed.length > 0;
  const unread = desks.filter((desk) => !deskAsksRead(desk));
  const allRead = !failed && unread.length === 0 && (board.data?.desks.length ?? 0) > 0;
  const acted = useFocusStore((state) => state.acted);
  const cleared = focusClearedToday(focus, acted, new Date(focus.now));
  if (replies.length === 0 && allRead) {
    return (
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <InboxZero
          closedToday={
            all.closed.filter(
              (entry) =>
                isClosedAsk(entry) && inboxClosedDay(entry.at, new Date(focus.now)) === "today",
            ).length
          }
          clearedToday={cleared}
          burst={<FocusBurst />}
          snoozed={inboxTabCount(all, "snoozed")}
          {...(wait.length === 0 ? {} : { wait: { count: wait.length, onOpen: props.onWait } })}
        />
        <div
          role="status"
          className="pointer-events-none absolute inset-x-0 top-3 flex justify-center gap-1.5 text-muted-foreground text-xs *:pointer-events-auto"
        >
          <FocusSentLine />
          <FocusUndoButton />
        </div>
      </div>
    );
  }
  return (
    <div className="chat-composer-lane min-h-0 flex-1 overflow-y-auto">
      <div className={cn(FOCUS_ARTICLE_CLASS, "min-h-full")}>
        {board.error === null ? null : (
          <InboxBoardFailed
            machines={board.failed.map(machineOf)}
            error={board.error}
            refreshing={board.loading}
            onRetry={board.refresh}
          />
        )}
        {replies.length === 0 ? (
          <>
            <SentRow />
            <InboxTabEmpty
              tab="needs"
              filtered={false}
              query=""
              unreadAsks={
                failed || unread.length > 0
                  ? { desk: !failed && unread.length === 1 ? unread[0]!.name : null }
                  : null
              }
              refreshing={board.loading}
              onConnect={board.source === null ? props.onConnect : null}
              onRefresh={board.refresh}
              onClearFilter={() => {}}
              onClearSearch={() => {}}
            />
          </>
        ) : (
          <>
            {/* The question's place on the card before it. */}
            <header className="flex min-w-0 flex-col gap-2.5">
              <SentRow />
              <h2 className="relative w-fit font-semibold text-2xl leading-tight tracking-tight">
                {allRead
                  ? gt`That's every decision for today`
                  : gt`Nothing else to decide that could be read`}
                {allRead ? <FocusBurst /> : null}
              </h2>
              {cleared === 0 ? null : (
                <p className="text-muted-foreground text-sm">{gt`${{ count: cleared }} cleared today`}</p>
              )}
            </header>
            {/* Rows are inset for their hover; their text lines up with the heading. */}
            <div className="-mx-3">
              <InboxGroup
                label={gt({
                  context: "group of the threads whose reply is unread",
                })`Replies to read`}
                rows={replies.map((entry, index) => (
                  <InboxThreadRow
                    key={entry.key}
                    index={index}
                    entry={entry}
                    source={machineOf(entry.thread.environmentId)}
                    onOpen={({ environmentId, id }) =>
                      void openThread({ environmentId, threadId: id })
                    }
                  />
                ))}
              />
            </div>
          </>
        )}
        {wait.length === 0 ? null : (
          <div className="-mx-2 flex">
            <Button size="xs" variant="ghost-muted" onClick={props.onWait}>
              <ListTodoIcon />
              {gt`${{ count: wait.length }} can wait`}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The last answer, while it can be taken back and for a moment after. */
function SentRow() {
  return (
    <div className="flex h-4 items-center gap-1.5 text-muted-foreground text-xs">
      <div role="status" className="flex min-w-0 items-center">
        <FocusSentLine />
      </div>
      <FocusUndoButton />
    </div>
  );
}
