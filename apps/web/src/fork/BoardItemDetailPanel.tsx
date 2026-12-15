import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { closeBoardPanel } from "./boardPanelStore";
import { workCell } from "./boardMap";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CopyIcon,
  GitForkIcon,
  TriangleAlertIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { RelativeTime } from "~/components/RelativeTime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";

import {
  boardViewSearch,
  boardItemDomain,
  findBoardItemById,
  rewriteBoardThreadLinks,
  type BoardItemRow,
} from "./board.logic";
import {
  DeskBadge,
  DomainBadge,
  ItemTypeBadge,
  LabelBadge,
  NotReadyBadge,
  WhenBadge,
} from "./boardBadges";
import { BoardItemAnswer } from "./BoardItemAnswer";
import type { BoardData } from "./boardData";
import type { BoardItemStep } from "./boardKeys.logic";
import { IconAction } from "./boardPanels";

/**
 * A Board item's Details tab: who it belongs to, its id, a way into the desk's bot thread, and
 * the item itself. `row` is null while the board loads or after the item closed on the desk.
 */
export function BoardItemDetailPanel(props: {
  itemKey: string;
  row: BoardItemRow | null;
  data: BoardData | null;
  deskColor: string | undefined;
  /** Opens the desk's bot thread full screen; null when the desk has no thread here. */
  onOpenDesk: (() => void) | null;
  /** For links in the item's Markdown; null when no environment is connected. */
  markdownEnvironmentId: EnvironmentId | null;
  /** Real thread on the desk's environment so images open in T3's native in-app preview. */
  mediaThreadRef: ScopedThreadRef | null;
  /** The Board panel's entry that pull request links open in. */
  panelRef: ScopedThreadRef | null;
  /** Opens a file link in a thread's side panel; null leaves it to the default app. */
  onOpenFile: ((path: string, line: number | undefined) => void) | null;
  onSelectItem: (key: string) => void;
  /** Runs once an answer to the item is sent. */
  onAnswered: () => void;
  onOpenDraft?: (ref: ScopedThreadRef) => void;
  /** Where the item sits in the list it was opened from; null when that list does not show it. */
  step: BoardItemStep | null;
  /** Before the desk badge, such as the Board tab's way back to its list. */
  leading?: ReactNode;
  /** After Open in, such as the Board tab's way to the full Board. */
  actions?: ReactNode;
}) {
  const gt = useGT();
  const { row } = props;
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const itemId = row?.item.id ?? props.itemKey;

  return (
    // Focusable so a click on the details' text keeps focus in a Board region and J/K keep working.
    <div data-board-keys tabIndex={-1} className="flex h-full min-h-0 flex-col outline-none">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-4 py-1.5">
        {props.leading}
        {row ? <DeskBadge desk={row.desk} color={props.deskColor} /> : null}
        <span className="min-w-0 truncate font-mono text-muted-foreground text-xs">{itemId}</span>
        <IconAction
          label={isCopied ? gt`Copied` : gt`Copy item id`}
          onClick={() => copyToClipboard(itemId, undefined)}
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
        </IconAction>
        <div className="min-w-0 flex-1" />
        {props.step === null ? null : (
          <BoardItemStepper step={props.step} onSelectItem={props.onSelectItem} />
        )}
        {row !== null && props.onOpenDesk !== null ? (
          <Button size="sm" variant="outline" className="shrink-0" onClick={props.onOpenDesk}>
            <ArrowUpRightIcon />
            {gt`Open in ${{ desk: row.desk.name }}`}
          </Button>
        ) : null}
        {props.actions}
      </div>
      <div className="min-h-0 flex-1">
        {row === null ? (
          <p className="p-4 text-muted-foreground text-sm">
            {props.data === null
              ? gt`Loading the board…`
              : gt`This item is no longer on the board.`}
          </p>
        ) : (
          <BoardItemDetails
            key={row.key}
            row={row}
            data={props.data}
            markdownEnvironmentId={props.markdownEnvironmentId}
            mediaThreadRef={props.mediaThreadRef}
            panelRef={props.panelRef}
            onOpenFile={props.onOpenFile}
            onSelectItem={props.onSelectItem}
            onAnswered={props.onAnswered}
            onOpenDraft={props.onOpenDraft}
          />
        )}
      </div>
    </div>
  );
}

/** Previous and next item buttons around "3 of 12", with their keys. Stops at either end. */
function BoardItemStepper(props: { step: BoardItemStep; onSelectItem: (key: string) => void }) {
  const gt = useGT();
  const { step } = props;
  const button = (key: string | null, label: string, hint: string, icon: ReactNode) => (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0"
            aria-label={label}
            aria-keyshortcuts={hint}
            // Not `disabled`: that would drop focus at either end, and the keys with it.
            aria-disabled={key === null || undefined}
            onClick={() => {
              if (key !== null) props.onSelectItem(key);
            }}
          />
        }
      >
        {icon}
        <Kbd>{hint}</Kbd>
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        {label} <Kbd>{hint}</Kbd>
      </TooltipPopup>
    </Tooltip>
  );
  return (
    <div
      role="group"
      aria-label={gt`Item navigation`}
      className="flex shrink-0 items-center gap-0.5"
    >
      {button(step.previousKey, gt`Previous item`, "K", <ChevronUpIcon />)}
      <span className="px-0.5 text-muted-foreground text-xs tabular-nums">
        {gt({
          context: "a board item's place in the list, like 3 of 12",
        })`${{ position: step.position }} of ${{ total: step.total }}`}
      </span>
      {button(step.nextKey, gt`Next item`, "J", <ChevronDownIcon />)}
    </div>
  );
}

function BoardItemDetails(props: {
  row: BoardItemRow;
  data: BoardData | null;
  markdownEnvironmentId: EnvironmentId | null;
  mediaThreadRef: ScopedThreadRef | null;
  panelRef: ScopedThreadRef | null;
  onOpenFile: ((path: string, line: number | undefined) => void) | null;
  onSelectItem: (key: string) => void;
  onAnswered: () => void;
  onOpenDraft: ((ref: ScopedThreadRef) => void) | undefined;
}) {
  const { item, desk } = props.row;
  const navigate = useNavigate();
  const gt = useGT();
  const showMap = () => {
    closeBoardPanel();
    void navigate({
      to: "/board",
      search: (previous) => ({
        boardEnvironment: previous.boardEnvironment,
        ...boardViewSearch(previous, "map"),
        boardDesk: desk.slug,
        boardNode: props.row.key,
      }),
    });
  };
  const domain = boardItemDomain(desk, item);
  const environmentId = props.markdownEnvironmentId ?? undefined;
  const mediaThreadRef = props.mediaThreadRef ?? undefined;
  const pullRequestPanelRef = props.panelRef ?? undefined;
  const onOpenFileInPanel = props.onOpenFile ?? undefined;
  // A board.py from before the details/folds split sends only the whole body.
  const details = item.details ?? item.body;
  const folds = item.details === null ? [] : item.folds;
  return (
    <div className="h-full overflow-y-auto px-4">
      <div className="chat-content-lane flex flex-col gap-4 py-4">
        {item.banner === null ? null : (
          <div
            role="note"
            className="flex gap-2 rounded-lg border border-warning/32 bg-warning/8 px-3 py-2 text-sm text-warning-foreground"
          >
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0">
              <span className="font-medium">
                <T context="board item banner prefix">Not ready:</T>
              </span>{" "}
              <ChatMarkdown
                inline
                text={rewriteBoardThreadLinks(item.banner)}
                cwd={undefined}
                environmentId={environmentId}
                mediaThreadRef={mediaThreadRef}
                pullRequestPanelRef={pullRequestPanelRef}
                onOpenFileInPanel={onOpenFileInPanel}
              />
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <div className="font-medium text-base leading-snug">
            <ChatMarkdown
              inline
              text={rewriteBoardThreadLinks(item.ask)}
              cwd={undefined}
              environmentId={environmentId}
              mediaThreadRef={mediaThreadRef}
              pullRequestPanelRef={pullRequestPanelRef}
              onOpenFileInPanel={onOpenFileInPanel}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
            {domain === null ? null : <DomainBadge domain={domain} />}
            <ItemTypeBadge type={item.type} />
            <WhenBadge when={item.when} startsAt={item.startsAt} />
            {item.banner === null ? null : <NotReadyBadge />}
            {item.labels.map((label) => (
              <LabelBadge key={label} label={label} />
            ))}
            {item.checked === null ? null : (
              <span>
                <T context="board item, followed by how long ago a bot last checked it">Checked</T>{" "}
                <RelativeTime timestamp={item.checked} />
              </span>
            )}
            <Button size="xs" variant="ghost" onClick={showMap}>
              <GitForkIcon />
              {gt`Project map`}
            </Button>
          </div>
        </div>

        {item.summary === "" ? null : (
          <div className="text-sm leading-relaxed">
            <ChatMarkdown
              inline
              text={rewriteBoardThreadLinks(item.summary)}
              cwd={undefined}
              environmentId={environmentId}
              mediaThreadRef={mediaThreadRef}
              pullRequestPanelRef={pullRequestPanelRef}
              onOpenFileInPanel={onOpenFileInPanel}
            />
          </div>
        )}

        <BoardItemAnswer
          itemKey={props.row.key}
          item={item}
          desk={desk}
          markdownEnvironmentId={props.markdownEnvironmentId}
          panelThreadRef={props.panelRef}
          onSent={props.onAnswered}
          onOpenDraft={props.onOpenDraft}
        />

        {item.unblocks.length === 0 ? null : (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">
              <T context="board item, followed by the items it unblocks">Unblocks</T>
            </span>
            {item.unblocks.map((ref) => {
              const target = findBoardItemById(props.data, ref, desk.slug);
              const work = desk.rows.find((row) => row.id === ref);
              if (!target && work)
                return (
                  <Button
                    key={ref}
                    size="xs-multiline"
                    variant="outline"
                    className="max-w-full"
                    onClick={showMap}
                  >
                    <span className="text-start wrap-anywhere">
                      {workCell(work, "what", "what for", "title") || ref}
                    </span>
                  </Button>
                );
              return target === null ? (
                <Badge key={ref} size="sm" variant="outline" className="max-w-full">
                  <span className="truncate font-mono">{ref}</span>
                </Badge>
              ) : (
                <Badge
                  key={ref}
                  size="sm"
                  variant="outline"
                  className="max-w-full cursor-pointer"
                  render={<button type="button" onClick={() => props.onSelectItem(target.key)} />}
                >
                  <span className="truncate font-mono">{ref}</span>
                </Badge>
              );
            })}
          </div>
        )}

        {details.trim() === "" ? null : (
          <div className="border-border border-t pt-4">
            <ChatMarkdown
              text={rewriteBoardThreadLinks(details)}
              cwd={undefined}
              environmentId={environmentId}
              mediaThreadRef={mediaThreadRef}
              pullRequestPanelRef={pullRequestPanelRef}
              onOpenFileInPanel={onOpenFileInPanel}
            />
          </div>
        )}

        {folds.map((fold) => (
          <details key={fold.title} className="group/fold rounded-lg border border-border">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 py-2 font-medium text-muted-foreground text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon className="size-3.5 shrink-0 group-open/fold:rotate-90" />
              {fold.title}
            </summary>
            <div className="border-border border-t px-3 py-3">
              <ChatMarkdown
                text={rewriteBoardThreadLinks(fold.text)}
                cwd={undefined}
                environmentId={environmentId}
                mediaThreadRef={mediaThreadRef}
                pullRequestPanelRef={pullRequestPanelRef}
                onOpenFileInPanel={onOpenFileInPanel}
              />
            </div>
          </details>
        ))}

        {item.path === "" ? null : (
          <p className="break-all font-mono text-2xs text-muted-foreground">{item.path}</p>
        )}
      </div>
    </div>
  );
}
