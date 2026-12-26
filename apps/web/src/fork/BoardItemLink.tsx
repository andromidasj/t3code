import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, InboxIcon, LayoutGridIcon, PanelRightOpenIcon } from "lucide-react";
import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  use,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import { ContextChipShell } from "~/components/contextChipParts";
import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";

import { ArtifactInlineLink } from "./ArtifactLink";
import { artifactLinks } from "./artifactLinks";
import { AskNowLabel } from "./AskReturned";
import { askBack, askReplyLine } from "./askTurns.logic";
import { boardDeskColors, boardItemKey, findBoardItem, plainBoardText } from "./board.logic";
import { DeskBadge, ItemTypeBadge, NotReadyBadge, WhenBadge } from "./boardBadges";
import { BoardItemAnswer, hasBoardReplyDraft } from "./BoardItemAnswer";
import type { BoardData } from "./boardData";
import {
  boardLinkItemKey,
  boardLinkKey,
  collectBareBoardLinkUris,
  formatBoardLinkHref,
  parseBoardLinkHref,
  type AskItemTarget,
  type BoardLinkTarget,
} from "./boardLinks";
import { BOARD_PATH } from "./boardNavigation";
import { IconAction } from "./boardPanels";
import { openBoardPanel } from "./boardPanelStore";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";
import { INBOX_PATH, useInboxMode } from "./inboxView";

/**
 * The merged Board's key for a link as the Board shows it now (boardLinkKey). A link from a
 * machine whose desk isn't loaded gets a key no desk has, rather than the bare slug another
 * machine's desk may hold.
 */
function linkItemKey(
  data: BoardData | null,
  target: BoardLinkTarget,
  environmentId: string | null | undefined,
) {
  return (
    boardLinkKey(data, target, environmentId) ??
    (environmentId
      ? boardItemKey(`${target.deskSlug}@${environmentId}`, target.itemId)
      : boardLinkItemKey(target))
  );
}

/**
 * Opens an item in the Board tab beside the thread, or on the Board page outside a thread; in
 * Inbox mode, where the Inbox lists it instead (its ask, else its tab), by the
 * link as written and its machine, which the Inbox resolves once that machine's Board is read.
 */
export function useOpenBoardItem(
  threadRef: ScopedThreadRef | undefined,
  target: BoardLinkTarget,
  environmentId: string | null | undefined,
) {
  const navigate = useNavigate();
  const inboxMode = useInboxMode();
  return (key: string) => {
    if (inboxMode) {
      void navigate({
        to: INBOX_PATH,
        search: {
          inboxFind: boardLinkItemKey(target),
          ...(environmentId ? { inboxFindIn: environmentId } : {}),
        },
      });
      return;
    }
    if (threadRef !== undefined) {
      useRightPanelStore.getState().openBoard(threadRef, { itemKey: key, scope: null });
      return;
    }
    openBoardPanel({ kind: "item", key });
    void navigate({ to: BOARD_PATH });
  };
}

/**
 * Set around an Inbox ask's text: its board links name items on the ask's own desk's machine, its
 * relative links (`resolved`, see rewriteAskItemLinks) the exact item on its own desk, and they
 * open beside the ask instead of leaving it.
 */
export const AskBoardLinks = createContext<{
  readonly environmentId: string | null;
  readonly resolved: ReadonlyMap<string, AskItemTarget>;
  readonly open: (target: AskItemTarget) => void;
} | null>(null);

/** A board link inside a sentence: its label (or live ask for bare URIs), opening the item. */
export function BoardItemInlineLink(props: {
  readonly target: BoardLinkTarget;
  readonly label: string | null;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly environmentId: EnvironmentId | null | undefined;
}) {
  const { boardEnabled } = useForkSettings();
  const board = useAnsweredBoardData(boardEnabled);
  const askLinks = use(AskBoardLinks);
  const environmentId = props.environmentId ?? props.threadRef?.environmentId;
  const openElsewhere = useOpenBoardItem(props.threadRef, props.target, environmentId);
  const resolved = askLinks?.resolved.get(formatBoardLinkHref(props.target));
  const key =
    resolved?.key ??
    linkItemKey(
      board.data,
      props.target,
      askLinks === null ? environmentId : askLinks.environmentId,
    );
  const open = () =>
    askLinks === null ? openElsewhere(key) : askLinks.open(resolved ?? { key, done: false });
  const linked = resolved?.done ? null : findBoardItem(board.data, key);
  const trimmed = props.label?.trim() ?? "";
  const explicitLabel = trimmed !== "" && parseBoardLinkHref(trimmed) === null ? trimmed : "";
  const displayLabel =
    explicitLabel || (linked === null ? props.target.itemId : plainBoardText(linked.item.ask));
  if (!boardEnabled || board.source === null) return <span>{displayLabel}</span>;
  return (
    <a
      href={formatBoardLinkHref(props.target)}
      onClick={(event) => {
        event.preventDefault();
        open();
      }}
    >
      {displayLabel}
    </a>
  );
}

function splitBoardInlineText(
  text: string,
  threadRef: ScopedThreadRef | undefined,
  environmentId: EnvironmentId | null | undefined,
): ReactNode {
  const board = collectBareBoardLinkUris(text);
  const artifacts = artifactLinks.collectBare(text);
  if (board.length + artifacts.length === 0) return text;
  const links = [
    ...board.map((match) => ({
      ...match,
      link: (
        <BoardItemInlineLink
          key={`${match.start}:${match.href}`}
          target={match.target}
          label={null}
          threadRef={threadRef}
          environmentId={environmentId}
        />
      ),
    })),
    ...artifacts.map((match) => ({
      ...match,
      link: (
        <ArtifactInlineLink
          key={`${match.start}:${match.href}`}
          target={match.target}
          label={null}
        />
      ),
    })),
  ].sort((a, b) => a.start - b.start);
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const match of links) {
    if (match.start < cursor) continue;
    if (match.start > cursor) nodes.push(text.slice(cursor, match.start));
    nodes.push(match.link);
    cursor = match.end;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

/** Turns bare `t3-board://` and `t3-artifact://` URIs in Markdown text children into links. */
export function renderBoardInlineMarkdownChildren(
  children: ReactNode,
  threadRef: ScopedThreadRef | undefined,
  environmentId: EnvironmentId | null | undefined,
): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === "string") {
      return splitBoardInlineText(child, threadRef, environmentId);
    }
    if (!isValidElement<{ children?: ReactNode; node?: { tagName?: string } }>(child)) {
      return child;
    }
    const markdownTagName = typeof child.type === "string" ? child.type : child.props.node?.tagName;
    if (markdownTagName === "code" || markdownTagName === "a") return child;
    if (!("children" in child.props)) return child;
    return cloneElement(
      child,
      undefined,
      renderBoardInlineMarkdownChildren(child.props.children, threadRef, environmentId),
    );
  });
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
  const { boardEnabled } = useForkSettings();
  const board = useAnsweredBoardData(boardEnabled);
  const environmentId = props.environmentId ?? props.threadRef?.environmentId;
  const open = useOpenBoardItem(props.threadRef, props.target, environmentId);
  const inboxMode = useInboxMode();
  const key = linkItemKey(board.data, props.target, environmentId);
  // Cards start folded to their tags and ask, unless a typed reply is waiting in one.
  const [expanded, setExpanded] = useState(() => hasBoardReplyDraft(key));
  if (!boardEnabled || board.source === null) return <p>{props.label}</p>;
  const row = findBoardItem(board.data, key);
  const openButton = (
    <IconAction
      label={inboxMode ? gt`Open in the Inbox` : gt`Open on the Board`}
      onClick={() => open(key)}
    >
      {inboxMode ? <InboxIcon /> : <PanelRightOpenIcon />}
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
  const returned = askBack(item);
  const line = returned?.entry.kind === "reply" ? askReplyLine(returned.entry.text) : "";
  const toggle = () => setExpanded((value) => !value);
  return (
    <div
      data-markdown-copy={props.markdown}
      data-fork-board-card={key}
      // The message's Markdown spaces every `p`, the answer's status line included.
      className="my-2 flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5 [&_p]:my-0!"
    >
      {/* The ask is the keyboard toggle; the rest of the header is a larger pointer target. */}
      <div className="flex min-w-0 cursor-pointer flex-col gap-2" onClick={toggle}>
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
          <span onClick={(event) => event.stopPropagation()}>{openButton}</span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-180",
            )}
          />
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          className="cursor-pointer text-start font-medium text-sm leading-snug"
          onClick={(event) => {
            event.stopPropagation();
            toggle();
          }}
        >
          {plainBoardText(item.ask)}
        </button>
        {/* Folded too: the bot posts only this card, not its reply. */}
        {line === "" ? null : (
          <p data-ask-reply-line className="text-sm leading-relaxed">
            {line}
          </p>
        )}
      </div>
      {expanded ? (
        <>
          {item.summary === "" || item.changes?.state === "same" ? null : (
            <div className="flex flex-col gap-1 text-sm">
              {returned === null ? null : <AskNowLabel item={item} />}
              <div className="text-muted-foreground leading-relaxed">
                {plainBoardText(item.summary)}
              </div>
            </div>
          )}
          <BoardItemAnswer
            itemKey={key}
            item={item}
            desk={desk}
            markdownEnvironmentId={props.environmentId ?? null}
            panelThreadRef={props.threadRef ?? null}
            collapseWhenSent
          />
        </>
      ) : null}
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
