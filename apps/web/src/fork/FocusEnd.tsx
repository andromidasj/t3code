import { useGT } from "gt-react";
import { ListTodoIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { useEnvironments } from "~/state/environments";

import { deskAsksRead } from "./board.logic";
import type { BoardDesk } from "./boardData";
import { FocusSentLine } from "./FocusTray";
import { inboxClosedDay, inboxTabCount, isClosedAsk } from "./inbox.logic";
import { InboxGroup } from "./InboxListRow";
import { InboxBoardFailed, InboxTabEmpty, InboxThreadRow } from "./InboxPage";
import { InboxZero } from "./InboxZero";
import type { FocusModel } from "./useFocus";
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
          snoozed={inboxTabCount(all, "snoozed")}
          {...(wait.length === 0 ? {} : { wait: { count: wait.length, onOpen: props.onWait } })}
        />
        <div
          role="status"
          className="pointer-events-none absolute inset-x-0 top-3 flex justify-center text-muted-foreground text-xs *:pointer-events-auto"
        >
          <FocusSentLine />
        </div>
      </div>
    );
  }
  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <WorkspacePageContainer width="expanded" className="min-h-full gap-5">
        {board.error === null ? null : (
          <InboxBoardFailed
            machines={board.failed.map(machineOf)}
            error={board.error}
            refreshing={board.loading}
            onRetry={board.refresh}
          />
        )}
        {replies.length === 0 ? (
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
        ) : (
          <>
            <header className="flex flex-col gap-1 px-3">
              <h2 className="font-semibold text-2xl tracking-tight">
                {allRead
                  ? gt`That's every decision for today`
                  : gt`Nothing else to decide that could be read`}
              </h2>
              <p role="status" className="flex min-h-5 items-center text-muted-foreground text-sm">
                <FocusSentLine />
              </p>
            </header>
            <InboxGroup
              label={gt({ context: "group of the threads whose reply is unread" })`Replies to read`}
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
          </>
        )}
        {wait.length === 0 ? null : (
          <div className="flex px-1.5">
            <Button size="xs" variant="ghost-muted" onClick={props.onWait}>
              <ListTodoIcon />
              {gt`${{ count: wait.length }} can wait`}
            </Button>
          </div>
        )}
      </WorkspacePageContainer>
    </div>
  );
}
