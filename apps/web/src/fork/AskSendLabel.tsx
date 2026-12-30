import { part, plural, useGT } from "gt-react";

import { askSendPlan, type AskPanelModel } from "./askPanel.logic";

/**
 * What the message box's Send takes while the thread asks something, in the words of its button,
 * and what it leaves; null for a thread that asks nothing.
 */
export function useAskSend(
  model: AskPanelModel,
  box: Parameters<typeof askSendPlan>[1] & { readonly running: boolean },
) {
  const gt = useGT();
  if (model.rows.length === 0) return null;
  const { answers: count, message, staysOpen, alone } = askSendPlan(model, box);
  const label =
    count === 0
      ? message
        ? gt`Send message`
        : gt({ context: "send the answers" })`Send`
      : message
        ? gt`${plural({ count }, { one: part`Send answer + message`, other: part`Send ${{ count }} answers + message` })}`
        : gt`${plural({ count }, { one: part`Send answer`, other: part`Send ${{ count }} answers` })}`;
  const stays = staysOpen > 0 && (count > 0 || message);
  // A plain message may steer the bot, so what goes behind its turn says so first.
  const note = alone
    ? gt`A command goes alone. Your answers wait.`
    : box.running && count > 0
      ? stays
        ? gt`${plural({ count: staysOpen }, { one: part`Waits its turn · ${{ count: staysOpen }} stays open`, other: part`Waits its turn · ${{ count: staysOpen }} stay open` })}`
        : gt`Waits its turn`
      : stays
        ? gt`${plural({ count: staysOpen }, { one: part`${{ count: staysOpen }} question stays open`, other: part`${{ count: staysOpen }} questions stay open` })}`
        : null;
  return { label, note };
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
