import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { LayoutGridIcon, PanelRightOpenIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { useComposerHandleContext } from "~/composerHandleContext";
import { ContextChipShell } from "~/components/contextChipParts";
import { Badge } from "~/components/ui/badge";
import { toastManager } from "~/components/ui/toast";
import { useRightPanelStore } from "~/rightPanelStore";

import { boardDeskColors, findBoardItem, plainBoardText } from "./board.logic";
import { DeskBadge, ItemTypeBadge, NotReadyBadge, WhenBadge } from "./boardBadges";
import { BoardItemAnswer } from "./BoardItemAnswer";
import { boardLinkItemKey, formatBoardLinkHref, type BoardLinkTarget } from "./boardLinks";
import { BOARD_PATH } from "./boardNavigation";
import { IconAction } from "./boardPanels";
import { openBoardPanel } from "./boardPanelStore";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { normalizeBoardSource, useForkSettings } from "./forkSettings";

/** The Board source when this Mac shows the Board, else "" (which reads nothing). */
function useShownBoardSource(): string {
  const { boardEnabled, boardUrl } = useForkSettings();
  return boardEnabled && normalizeBoardSource(boardUrl) !== null ? boardUrl : "";
}

/** Opens an item in the Board tab beside the thread, or on the Board page outside a thread. */
function useOpenBoardItem(threadRef: ScopedThreadRef | undefined) {
  const navigate = useNavigate();
  return (key: string) => {
    if (threadRef !== undefined) {
      useRightPanelStore.getState().openBoard(threadRef, { itemKey: key, scope: null });
      return;
    }
    openBoardPanel({ kind: "item", key });
    void navigate({ to: BOARD_PATH });
  };
}

/** A board link inside a sentence: its label, opening the item beside the thread. */
export function BoardItemInlineLink(props: {
  readonly target: BoardLinkTarget;
  readonly label: string;
  readonly threadRef: ScopedThreadRef | undefined;
}) {
  const source = useShownBoardSource();
  const open = useOpenBoardItem(props.threadRef);
  if (source === "") return <span>{props.label}</span>;
  return (
    <a
      href={formatBoardLinkHref(props.target)}
      onClick={(event) => {
        event.preventDefault();
        open(boardLinkItemKey(props.target));
      }}
    >
      {props.label}
    </a>
  );
}

/**
 * A board link alone in its paragraph: the item as the Board has it now, with its answers. Falls
 * back to the link's label while the board loads, or when the item has left the board.
 */
export function BoardItemCard(props: {
  readonly target: BoardLinkTarget;
  readonly label: string;
  /** The link as written, for copying the card. */
  readonly markdown: string;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly environmentId: EnvironmentId | null | undefined;
}) {
  const gt = useGT();
  const source = useShownBoardSource();
  const board = useAnsweredBoardData(source);
  const open = useOpenBoardItem(props.threadRef);
  // Side panes and pop-outs provide no composer here, so an answer never lands in another thread's.
  const composerRef = useComposerHandleContext();
  if (source === "") return <p>{props.label}</p>;
  const key = boardLinkItemKey(props.target);
  const row = findBoardItem(board.data, key);
  const openButton = (
    <IconAction label={gt`Open on the Board`} onClick={() => open(key)}>
      <PanelRightOpenIcon />
    </IconAction>
  );

  if (row === null) {
    return (
      <div
        data-markdown-copy={props.markdown}
        className="my-2 flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
      >
        <LayoutGridIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{props.label}</span>
        <span className="shrink-0 text-muted-foreground text-xs">
          {board.data === null ? gt`Loading the board…` : gt`No longer on the board`}
        </span>
        {openButton}
      </div>
    );
  }

  const { item, desk } = row;
  const addToMessage = (message: string) => {
    const composer = composerRef?.current;
    const prompt = composer?.getSendContext().prompt ?? "";
    const separator = prompt === "" || prompt.endsWith("\n") ? "" : "\n";
    if (composer?.insertTextAtEnd(`${separator}${message}`) === true) return;
    toastManager.add({
      type: "error",
      title: gt`Unable to add to your message`,
      description: gt`The composer is busy; try again once it is ready.`,
    });
  };
  return (
    <div
      data-markdown-copy={props.markdown}
      data-fork-board-card={key}
      // The message's Markdown spaces every `p`, the answer's status line included.
      className="my-2 flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5 [&_p]:my-0!"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <DeskBadge desk={desk} color={boardDeskColors(board.data).get(desk.slug)} />
        <ItemTypeBadge type={item.type} />
        <WhenBadge when={item.when} startsAt={item.startsAt} />
        {item.banner === null ? null : <NotReadyBadge />}
        {item.status === "working" ? (
          <Badge size="sm" variant="info" className="shrink-0">
            <T context="board item a bot is acting on after the user answered">In progress</T>
          </Badge>
        ) : null}
        <div className="min-w-0 flex-1" />
        {openButton}
      </div>
      <button
        type="button"
        className="cursor-pointer text-start font-medium text-sm leading-snug hover:underline"
        onClick={() => open(key)}
      >
        {plainBoardText(item.ask)}
      </button>
      {item.summary === "" ? null : (
        <div className="text-muted-foreground text-sm leading-relaxed">
          {plainBoardText(item.summary)}
        </div>
      )}
      <BoardItemAnswer
        itemKey={key}
        item={item}
        desk={desk}
        markdownEnvironmentId={props.environmentId ?? null}
        panelThreadRef={props.threadRef ?? null}
        onAddToMessage={
          composerRef !== null && props.threadRef !== undefined ? addToMessage : undefined
        }
        collapseWhenSent
      />
    </div>
  );
}

/** A board link in the composer, drawn as one chip with the item's ask. */
export function ComposerBoardLinkChip({
  label,
  itemId,
  inert = false,
  ...props
}: {
  readonly label: string;
  readonly itemId: string;
  /** No tooltip or focus stop, for chips inside another control. */
  readonly inert?: boolean;
} & Omit<ComponentProps<typeof ContextChipShell>, "icon" | "label" | "tooltip" | "kind">) {
  const gt = useGT();
  return (
    <ContextChipShell
      {...props}
      kind="mention"
      icon={<LayoutGridIcon aria-hidden className="size-[1em] shrink-0" />}
      label={label}
      tooltip={inert ? undefined : gt`Board item ${{ item: itemId }}`}
    />
  );
}
