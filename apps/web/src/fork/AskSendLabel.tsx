import { part, plural, useGT } from "gt-react";

import type { AskPanelModel } from "./askPanel.logic";

/**
 * What the next press of the message box's Send takes while the thread asks something, in the
 * words of its button, and what stays: the answers go first, and the message with the press after.
 * Null for a thread that asks nothing, unless its message was `left` behind as the answers went.
 */
export function useAskSend(
  { answers, rows }: Pick<AskPanelModel, "answers" | "rows">,
  box: { readonly message: boolean; readonly left: boolean; readonly running: boolean },
) {
  const gt = useGT();
  if (rows.length === 0 && !(box.left && box.message)) return null;
  const count = answers.length;
  const staysOpen = rows.length - count;
  if (count === 0) {
    return {
      label: box.message ? gt`Send message` : gt({ context: "send the answers" })`Send`,
      note:
        box.message && staysOpen > 0
          ? gt`${plural({ count: staysOpen }, { one: part`${{ count: staysOpen }} question stays open`, other: part`${{ count: staysOpen }} questions stay open` })}`
          : null,
    };
  }
  // A plain message may steer the bot, so what goes behind its turn says so first.
  const stays = box.message
    ? box.running
      ? gt`Waits its turn · your message stays here`
      : gt`your message stays here`
    : box.running
      ? staysOpen > 0
        ? gt`${plural({ count: staysOpen }, { one: part`Waits its turn · ${{ count: staysOpen }} stays open`, other: part`Waits its turn · ${{ count: staysOpen }} stay open` })}`
        : gt`Waits its turn`
      : staysOpen > 0
        ? gt`${plural({ count: staysOpen }, { one: part`${{ count: staysOpen }} question stays open`, other: part`${{ count: staysOpen }} questions stay open` })}`
        : null;
  return {
    label: gt`${plural({ count }, { one: part`Send answer`, other: part`Send ${{ count }} answers` })}`,
    note: stays,
  };
}

interface AskSend {
  readonly label: string;
  readonly note: string | null;
}

/** Beside Send where there is room, else under its label: neither moves the panel above it. */
export function AskSendNote({ note }: Pick<AskSend, "note">) {
  return note === null ? null : (
    <span
      role="status"
      data-testid="ask-send-note"
      className="sr-only shrink-0 whitespace-nowrap text-muted-foreground text-xs @xl/composer-surface:not-sr-only"
    >
      {note}
    </span>
  );
}

/** What Send's button reads. */
export function AskSendLabel({ label, note }: AskSend) {
  return (
    <span className="flex flex-col items-center text-center leading-tight">
      {label}
      {note === null ? null : (
        <span className="font-normal text-2xs leading-none @xl/composer-surface:hidden">
          {note}
        </span>
      )}
    </span>
  );
}
