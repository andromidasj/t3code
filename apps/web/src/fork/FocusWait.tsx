import { useGT } from "gt-react";
import { CheckIcon, EllipsisIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { MenuItem, MenuSeparator } from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";
import { useEnvironments } from "~/state/environments";

import { askListLine } from "./askTurns.logic";
import { boardItemDomain, findBoardItem, plainBoardText } from "./board.logic";
import { boardAnswerPreview, boardItemAnswers } from "./boardAnswer.logic";
import { findBoardSentAnswer, useAnsweredBoardData } from "./boardSentAnswers";
import { inlineOptions, stableRows, type FocusRow } from "./focus.logic";
import { useDestinationName } from "./FocusTray";
import { inboxMovePlace, type InboxItemEntry } from "./inbox.logic";
import { InboxGroup, InboxListRow, InboxRowLines, InboxRowMenu, InboxRows } from "./InboxListRow";
import { InboxEmpty, InboxListBody, useInboxListProps } from "./InboxListShell";
import { InboxMoveMenuItems } from "./InboxMoveMenu";
import { askGlyph, InboxBoardFailed, InboxRequestRow } from "./InboxPage";
import { InboxSearchField, InboxSearchQuery, useInboxSearch } from "./inboxSearch";
import { inboxThreadTitle } from "./InboxSidebar";
import { inboxSearchKey, setInboxSearch } from "./inboxUiStore";
import { focusInboxList, useActiveSpaceViewKey } from "./inboxView";
import type { FocusModel } from "./useFocus";
import { useAskDestination, useFocusAnswer } from "./useFocusAnswer";
import {
  scopedLinkRef,
  useMoveInboxAsk,
  useOpenInboxRequest,
  useOpenThread,
  useSearchedInboxModel,
} from "./useInbox";

/**
 * What can wait: a line for each ask with its answers beside it. Rows keep their places while the
 * list is open, an answered one too, so a second press never lands on the row that moved up. A
 * search finds today's as well.
 */
export function FocusWait(props: {
  readonly focus: FocusModel;
  readonly onOpen: (row: FocusRow) => void;
}) {
  const gt = useGT();
  const { focus } = props;
  const { all, board, today, wait } = focus;
  const { environments } = useEnvironments();
  const spaceKey = useActiveSpaceViewKey();
  const search = useInboxSearch("needs");
  const searching = search !== null && search.trim() !== "";
  const searched = useSearchedInboxModel(all);
  const openRequest = useOpenInboxRequest();
  const answered = useAnsweredBoardData(true);
  const listRef = useRef<HTMLDivElement>(null);
  const found = new Set([...searched.needs, ...searched.requests].map((row) => row.key));

  const waiting = wait.filter((row): row is InboxItemEntry => row.kind === "item");
  const [kept, setKept] = useState<ReadonlyArray<InboxItemEntry>>(waiting);
  // One answered here holds its place, said to be answered; one that went elsewhere leaves.
  const rows = stableRows(kept, waiting, (row) => {
    const item = findBoardItem(answered.data, row.key);
    if (item === null || findBoardSentAnswer(answered.sent, row.key, item.item) === null) {
      return null;
    }
    return item.item === row.row.item ? row : { ...row, row: item };
  });
  if (rows !== kept) setKept(rows);

  const shown = searching ? waiting.filter((row) => found.has(row.key)) : rows;
  const todayFound = searching ? today.filter((row) => found.has(row.key)) : [];
  const results = shown.length + todayFound.length;
  const leaveSearch = () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    focusInboxList(listRef.current);
  };
  const clearSearch = () => {
    setInboxSearch(inboxSearchKey(spaceKey, "needs"), null);
    leaveSearch();
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus onto the list as it opens, so its keys work without a click
  useEffect(() => {
    focusInboxList(listRef.current);
  }, []);
  const label = gt({ context: "the asks that aren't for today" })`Can wait`;
  const listProps = useInboxListProps({ ref: listRef, tab: "needs", label, search, clearSearch });
  const ask = (entry: InboxItemEntry, index: number) => (
    <FocusWaitRow
      key={entry.key}
      entry={entry}
      index={index}
      focus={focus}
      onOpen={() => props.onOpen(entry)}
    />
  );
  return (
    <InboxListBody
      listProps={listProps}
      field={
        <InboxSearchField
          tab="needs"
          query={search ?? ""}
          results={results}
          onLeave={leaveSearch}
        />
      }
      toolbar={null}
      pills={null}
      notice={
        board.error === null ? null : (
          <InboxBoardFailed
            machines={board.failed.map(
              (id) => environments.find((entry) => entry.environmentId === id)?.label ?? "",
            )}
            error={board.error}
            refreshing={board.loading}
            onRetry={board.refresh}
          />
        )
      }
    >
      {results === 0 ? (
        <InboxEmpty
          query={searching ? search.trim() : ""}
          searchHint={gt`Try fewer words, or the name of a desk or a thread.`}
          filtered={false}
          refreshing={board.loading}
          onConnect={null}
          onRefresh={board.refresh}
          onClearFilter={() => {}}
          onClearSearch={clearSearch}
          otherwise={{
            icon: askGlyph("decide"),
            title: gt`Nothing is waiting`,
            detail: gt`Asks that don't need an answer today show up here.`,
            refresh: gt`Check again`,
          }}
        />
      ) : (
        <InboxSearchQuery query={searching ? search : ""}>
          <div className="flex flex-col gap-4">
            {todayFound.length === 0 ? null : (
              <InboxGroup
                label={gt({ context: "group of the decisions for today" })`Today`}
                rows={todayFound.map((row, index) =>
                  row.kind === "item" ? (
                    ask(row, index)
                  ) : (
                    <InboxRequestRow
                      key={row.key}
                      entry={row}
                      index={index}
                      machine={
                        environments.find(
                          (entry) => entry.environmentId === row.thread.environmentId,
                        )?.label ?? ""
                      }
                      shown={false}
                      onOpen={(entry) => void openRequest(entry)}
                    />
                  ),
                )}
              />
            )}
            {shown.length === 0 ? null : searching ? (
              <InboxGroup
                label={label}
                rows={shown.map((row, index) => ask(row, todayFound.length + index))}
              />
            ) : (
              <InboxRows label={label} rows={shown.map(ask)} />
            )}
          </div>
        </InboxSearchQuery>
      )}
    </InboxListBody>
  );
}

/** One ask that can wait. Its answers, and where they go, sit beside its lines. */
function FocusWaitRow(props: {
  readonly entry: InboxItemEntry;
  readonly index: number;
  readonly focus: FocusModel;
  readonly onOpen: () => void;
}) {
  const title = plainBoardText(props.entry.row.item.ask);
  return (
    <InboxListRow
      entryKey={props.entry.key}
      title={title}
      index={props.index}
      onOpen={props.onOpen}
      aside={<FocusWaitAnswers {...props} title={title} />}
    >
      <FocusWaitLines entry={props.entry} title={title} />
    </InboxListRow>
  );
}

function FocusWaitLines(props: { readonly entry: InboxItemEntry; readonly title: string }) {
  const gt = useGT();
  const { item, desk } = props.entry.row;
  const thread = useThreadShell(scopedLinkRef(item.thread));
  return (
    <InboxRowLines
      glyph={askGlyph(item.type)}
      title={props.title}
      source={thread === null ? desk.name : inboxThreadTitle(thread.title, gt)}
      sourceColor={boardItemDomain(desk, item)?.color ?? null}
      summary={item.banner ?? askListLine(item)}
      at={props.entry.at}
    />
  );
}

function FocusWaitAnswers(props: {
  readonly entry: InboxItemEntry;
  readonly title: string;
  readonly focus: FocusModel;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { title } = props;
  const { row } = props.entry;
  const destination = useAskDestination(row);
  const { placed } = destination;
  const answer = useFocusAnswer(row, destination, () => {});
  const name = useDestinationName(placed);
  const moveAsk = useMoveInboxAsk(props.focus.all);
  const openThread = useOpenThread();
  const place = destination.gone ? null : inboxMovePlace(props.focus.all, row.key);
  const owner = scopedLinkRef(row.item.thread ?? row.desk.thread);
  // Opened, it says where the answer can go instead.
  const options = destination.gone ? null : inlineOptions(boardItemAnswers(row.item));
  const given = answer.held ?? answer.sent?.answer;
  if (!answer.open) {
    return (
      <span className="relative flex w-80 shrink-0 items-center justify-end gap-1.5 pe-3 text-muted-foreground text-xs @max-3xl/inbox:hidden">
        <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
        <span className="min-w-0 truncate">
          {given === undefined
            ? gt`Answered`
            : gt`You answered: ${{ answer: boardAnswerPreview(given) }}`}
        </span>
      </span>
    );
  }
  return (
    <div className="relative flex w-80 shrink-0 flex-col items-end gap-0.5 self-center pe-2 @max-3xl/inbox:hidden">
      <div
        role="group"
        aria-label={gt`Answers to ${{ ask: title }}`}
        className="flex items-center gap-1"
      >
        {options === null ? (
          <Button size="xs" variant="outline" onClick={props.onOpen}>
            {gt({ context: "verb, opens an ask to answer it" })`Answer`}
          </Button>
        ) : (
          options.map((option) => (
            <Button
              key={option.label}
              size="xs"
              variant="outline"
              // Not `disabled`: focus stays on the button that sent.
              aria-disabled={answer.locked || undefined}
              onClick={(event) => {
                if (event.detail < 2) void answer.send(option.label);
              }}
            >
              {answer.pending === option.label ? <Spinner size="sm" aria-hidden /> : null}
              {option.label}
            </Button>
          ))
        )}
        {place === null && owner === null ? null : (
          <InboxRowMenu icon={EllipsisIcon} label={gt`More for ${{ ask: title }}`}>
            {place === null ? null : (
              <InboxMoveMenuItems
                place={place}
                onMove={(move) => void moveAsk(row, move)}
                submenu={owner !== null}
              />
            )}
            {place === null || owner === null ? null : <MenuSeparator />}
            {owner === null ? null : (
              <MenuItem onClick={() => void openThread(owner)}>{gt`Open thread`}</MenuItem>
            )}
          </InboxRowMenu>
        )}
      </div>
      <span
        role={answer.error === null ? undefined : "alert"}
        className={cn(
          "max-w-full truncate pe-1 text-2xs text-muted-foreground",
          answer.error !== null && "text-destructive-foreground",
          answer.error === null && !destination.connected && "text-warning-foreground",
        )}
      >
        {answer.error ??
          (destination.gone
            ? gt`Its thread is gone`
            : placed === null
              ? gt`Nowhere to send answers yet`
              : destination.connected
                ? gt`To ${{ thread: name }}`
                : gt`Its machine is offline`)}
      </span>
    </div>
  );
}
