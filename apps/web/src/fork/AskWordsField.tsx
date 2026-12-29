import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import type { DragEvent, KeyboardEvent } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";

import { askFilesItem } from "./askFiles";
import { hasWritten, type AskPanelRow } from "./askPanel.logic";
import { useBoardReplyAttachments } from "./BoardReplyAttachments";

/** An ask's answer in the user's words, which takes images and files as the message box does. */
export function AskWordsField(props: {
  readonly panelKey: string;
  readonly environmentId: EnvironmentId;
  readonly row: AskPanelRow;
  readonly disabled: boolean;
  readonly autoFocus: boolean;
  readonly doneLabel: string;
  readonly sends: boolean;
  readonly onWords: (text: string) => void;
  readonly onAttach: () => void;
  /** The answer is finished; `now` sends every answer whatever is left. */
  readonly onDone: (now: boolean) => void;
  /** Back to the choices; absent without any. */
  readonly onClose: (() => void) | undefined;
  readonly onProblem: (problem: string | null) => void;
}) {
  const gt = useGT();
  const { row, disabled, onClose } = props;
  const { ask, version } = row;
  const attached = useBoardReplyAttachments({
    itemKey: askFilesItem(props.panelKey, version),
    environmentId: props.environmentId,
    shown: true,
    accepting: !disabled,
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
        if (hasWritten(row)) props.onDone(false);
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
          size="sm"
          rows={1}
          disabled={disabled}
          autoFocus={props.autoFocus}
          value={row.words}
          aria-label={gt`Your answer to: ${{ question: ask.question }}`}
          placeholder={gt`Answer in your own words`}
          onChange={(event) => props.onWords(event.currentTarget.value)}
          onPaste={attached.onPaste}
          onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.metaKey || event.ctrlKey) props.onDone(true);
            else if (hasWritten(row)) props.onDone(false);
          }}
        />
        {attached.button}
        <Button
          type="submit"
          size="sm"
          variant={props.sends ? "default" : "outline"}
          disabled={disabled || !hasWritten(row)}
        >
          {props.doneLabel}
        </Button>
      </div>
    </form>
  );
}
