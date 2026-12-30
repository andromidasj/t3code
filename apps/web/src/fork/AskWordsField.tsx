import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";
import type { DragEvent, KeyboardEvent, Ref } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { resolveShortcutCommand } from "~/keybindings";
import { cn } from "~/lib/utils";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { askFilesItem } from "./askFiles";
import { hasWritten, type AskPanelRow } from "./askPanel.logic";
import { useBoardReplyAttachments } from "./BoardReplyAttachments";

/** An ask's answer in the user's words, which takes images and files as the message box does. */
export function AskWordsField(props: {
  readonly panelKey: string;
  readonly environmentId: EnvironmentId;
  readonly row: AskPanelRow;
  readonly fieldRef: Ref<HTMLTextAreaElement>;
  readonly autoFocus: boolean;
  /** The field's own button, which sends nothing; null where only Send is left. */
  readonly doneLabel: string | null;
  readonly onWords: (text: string) => void;
  readonly onAttach: () => void;
  readonly onDone: () => void;
  /** Enter goes on to the next ask, or does what the message box's Send does. */
  readonly onEnter: () => void;
  /** The send-and-next key. */
  readonly onSendKey: () => void;
  /** Back to the choices; absent without any. */
  readonly onClose: (() => void) | undefined;
  readonly onProblem: (problem: string | null) => void;
}) {
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { row, onClose } = props;
  const { ask, version } = row;
  const attached = useBoardReplyAttachments({
    itemKey: askFilesItem(props.panelKey, version),
    environmentId: props.environmentId,
    shown: true,
    accepting: true,
    onError: props.onProblem,
    onAttach: props.onAttach,
  });
  // The chat around the panel takes dropped files too, for its message; these are the answer's.
  const takesDrag =
    (handler: (event: DragEvent<HTMLFormElement>) => void, ends = false) =>
    (event: DragEvent<HTMLFormElement>) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      handler(event);
      event.stopPropagation();
      if (ends) event.currentTarget.ownerDocument.defaultView?.dispatchEvent(new Event("dragend"));
    };
  const drop = attached.dropHandlers;
  return (
    <form
      ref={attached.bindForm}
      className={cn(
        "flex flex-col gap-1.5 rounded-lg",
        attached.dragActive && "ring-2 ring-primary/60 ring-inset",
      )}
      onSubmit={(event) => {
        event.preventDefault();
        if (hasWritten(row)) props.onDone();
      }}
      onKeyDown={(event) => {
        // In the chat Escape stops the bot, among others. An image opened from here has its own.
        const here = event.target instanceof Node && event.currentTarget.contains(event.target);
        if (event.key !== "Escape" || !here || onClose === undefined) return;
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onDragEnter={takesDrag(drop.onDragEnter, true)}
      onDragOver={takesDrag(drop.onDragOver)}
      onDragLeave={takesDrag(drop.onDragLeave)}
      onDrop={takesDrag(drop.onDrop, true)}
    >
      {attached.strip}
      <div className="flex items-end gap-1.5">
        <Textarea
          ref={props.fieldRef}
          size="sm"
          rows={1}
          autoFocus={props.autoFocus}
          value={row.words}
          aria-label={gt`Your answer to: ${{ question: ask.question }}`}
          placeholder={gt`Answer in your own words`}
          onChange={(event) => props.onWords(event.currentTarget.value)}
          onPaste={attached.onPaste}
          onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
            if (event.nativeEvent.isComposing) return;
            const plain =
              event.key === "Enter" &&
              !(event.shiftKey || event.metaKey || event.ctrlKey || event.altKey);
            // Other keys with Enter keep their own meaning, such as steering a queued message.
            const sends =
              !plain &&
              resolveShortcutCommand(event.nativeEvent, keybindings, {
                context: { composerFocus: true },
              }) === "composer.sendAndNextThread";
            if (!plain && !sends) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            if (sends) props.onSendKey();
            else props.onEnter();
          }}
        />
        {attached.button}
        {props.doneLabel === null ? null : (
          <Button type="submit" size="sm" variant="outline" disabled={!hasWritten(row)}>
            {props.doneLabel}
          </Button>
        )}
      </div>
    </form>
  );
}
