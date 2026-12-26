import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { ReplyIcon } from "lucide-react";
import type { ReactNode } from "react";

import { findMessageAsk, splitBoardMessage, type MessageAsk } from "./askTurns.logic";
import { plainBoardText } from "./board.logic";
import { useOpenBoardItem } from "./BoardItemLink";
import { formatBoardLinkHref } from "./boardLinks";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";

interface MessagePlace {
  readonly environmentId: EnvironmentId | null | undefined;
  readonly threadRef: ScopedThreadRef | null;
  /** Draws a part's own text. */
  readonly children: (text: string) => ReactNode;
}

/**
 * A sent message with each `Board <id>:` it opens with shown as the ask it is for, a link to it.
 * Only the display changes: copy, edit and send keep the text as sent. Any other message, or an
 * ask the Board doesn't list, shows as written.
 */
export function BoardMessageText(props: MessagePlace & { readonly text: string }) {
  // Decided before the Board is read, so an ordinary message never subscribes to it.
  return props.text.startsWith("Board ") ? (
    <BoardMessageParts {...props} />
  ) : (
    props.children(props.text)
  );
}

function BoardMessageParts(props: MessagePlace & { readonly text: string }) {
  const { boardEnabled } = useForkSettings();
  const { data } = useAnsweredBoardData(boardEnabled);
  const place = {
    environmentId: props.environmentId ?? null,
    threadId: props.threadRef?.threadId ?? null,
  };
  const find = (itemId: string) => findMessageAsk(data, itemId, place);
  const parts = splitBoardMessage(props.text, (itemId) => find(itemId) !== null);
  if (parts === null) return props.children(props.text);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {parts.map((part, index) => {
        const ask = part.itemId === null ? null : find(part.itemId);
        return (
          // oxlint-disable-next-line react/no-array-index-key -- a sent message's parts never reorder
          <div key={index} className="min-w-0">
            {ask === null ? null : (
              <MessageAskLink ask={ask} prefix={part.prefix} threadRef={props.threadRef} />
            )}
            {part.text === "" ? null : props.children(part.text)}
          </div>
        );
      })}
    </div>
  );
}

function MessageAskLink(props: {
  readonly ask: MessageAsk;
  readonly prefix: string;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { ask } = props;
  const open = useOpenBoardItem(props.threadRef ?? undefined, ask.target, ask.environmentId);
  const title = plainBoardText(ask.ask);
  return (
    <div
      data-board-message-ask
      data-markdown-copy={props.prefix}
      data-thread-find-ignore
      className="mb-1 flex min-w-0 items-center gap-1.5 text-message-foreground/70 text-xs"
    >
      <ReplyIcon aria-hidden className="size-3 shrink-0" />
      <a
        href={formatBoardLinkHref(ask.target)}
        aria-label={gt`Open the ask ${{ ask: title }}`}
        className="min-w-0 truncate rounded-sm outline-none hover:text-message-foreground hover:underline focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={(event) => {
          event.preventDefault();
          open(ask.key);
        }}
      >
        {title}
      </a>
    </div>
  );
}
