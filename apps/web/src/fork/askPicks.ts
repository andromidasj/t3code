import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, type useMessages } from "gt-react";

import { pendingDraftWork } from "~/components/chat/pendingDraftWork";
import { composerTargetKey } from "~/composerDraftStore";

import { askFilesItem, readAskFiles } from "./askFiles";
import { askPanelKey, clearSentPicks, readAskPanel, setAskProblem, tryAsks } from "./askPanelStore";
import { holdAsks } from "./askSend";
import { releaseBoardAnswer, reserveBoardAnswer, sendableAttachments } from "./boardAnswerSend";
import { replyAttachmentsDraftId } from "./inboxReply";
import { readOpenAsks } from "./threadAskStore";
import { askAnswerMessage, askVersion } from "./threadAsks.logic";
import { readThreadsInboxSpace } from "./threadsInboxMode";

const BLOCKED = {
  changed: msg("The question changed or was answered elsewhere, so nothing was sent."),
  unread: msg("Couldn't check that the question is still open, so nothing was sent. Try again."),
  files: msg("The attached files couldn't be uploaded, so nothing was sent. Try again."),
  adding: msg(
    "A file was still being added, so nothing was sent. Check your files and send again.",
  ),
  repicked: msg(
    "Your answers changed while your dictation was finishing, so nothing was sent. Check them and send again.",
  ),
};
export type AskSendProblem = (typeof BLOCKED)[keyof typeof BLOCKED];

type SendableAttachment = Extract<
  Awaited<ReturnType<typeof sendableAttachments>>,
  { readonly kind: "ready" }
>["uploaded"][number];

/** The thread's picked answers, taken for one message. */
export interface AskPicksSend {
  /** The message that carries them, with what the user typed along and how many files that has. */
  readonly text: (note: string, noteFiles: number) => string;
  /**
   * Uploads their files, to go after the note's own; rejects, saying so in the panel, unless all
   * of them are up.
   */
  readonly attachments: (
    messages: ReturnType<typeof useMessages>,
  ) => Promise<readonly SendableAttachment[]>;
  /** Why they must not go out after all, read from the conversation just before they would. */
  readonly check: () => Promise<AskSendProblem | null>;
  /** Whether they reached the conversation although their send failed. */
  readonly landed: (messageId: string) => Promise<boolean>;
  readonly sent: (messageId: string) => void;
  /** Ends the send: picks that didn't go out show again. */
  readonly end: () => void;
}

const picksOf = (ref: ScopedThreadRef) => {
  if (readThreadsInboxSpace() === null) return [];
  const key = askPanelKey(ref);
  return readAskPanel(key, readOpenAsks().get(key) ?? []).answers;
};

export const hasAskPicks = (ref: ScopedThreadRef | null): boolean =>
  ref !== null && picksOf(ref).length > 0;

/** A draft that runs a command, not a note: a path starts with a slash too, and has another. */
export const isCommandDraft = (prompt: string): boolean => /^\s*\/[^\s/]*(?:\s|$)/u.test(prompt);

/** The answers a send pressed now would take, to compare once it goes ahead. */
export const askPicksNow = (ref: ScopedThreadRef | null): string | null => {
  const picks = ref === null ? [] : picksOf(ref);
  return ref === null || picks.length === 0
    ? null
    : JSON.stringify(
        picks.map(({ ask, answer, inWords }) => {
          const version = askVersion(ask);
          const files = inWords ? readAskFiles(askPanelKey(ref), version) : [];
          return [version, answer, files.map(({ id }) => id)];
        }),
      );
};

/** Whether a send that waited since `pressed` would take other answers; says so in the panel. */
export function askPicksChanged(ref: ScopedThreadRef | null, pressed: string | null): boolean {
  const now = askPicksNow(ref);
  if (ref === null || now === null || now === pressed) return false;
  setAskProblem(askPanelKey(ref), BLOCKED.repicked);
  return true;
}

/** Whether the thread's asks were all left for later. */
export function skippedAllAsks(ref: ScopedThreadRef): boolean {
  const key = askPanelKey(ref);
  return (
    readThreadsInboxSpace() !== null && readAskPanel(key, readOpenAsks().get(key) ?? []).allSkipped
  );
}

/** Takes the thread's picks for one message, or null with none, or while one is on its way. */
export function takeAskPicks(ref: ScopedThreadRef): AskPicksSend | null {
  const answers = picksOf(ref);
  if (answers.length === 0) return null;
  const asks = answers.map(({ ask }) => ask);
  const hold = holdAsks(ref, asks);
  if (hold === null) return null;
  const key = askPanelKey(ref);
  setAskProblem(key, null);
  // The field for words lets no file come or go meanwhile.
  const items = asks.map((ask) => askFilesItem(key, askVersion(ask)));
  for (const item of items) reserveBoardAnswer(item);
  const parts = answers.map(({ ask, answer, inWords }, index) => {
    const draft = replyAttachmentsDraftId(items[index]!);
    return {
      ask,
      answer,
      draft,
      files: inWords ? readAskFiles(key, askVersion(ask)) : [],
      adding: inWords && pendingDraftWork.has(composerTargetKey(draft)),
    };
  });
  const total = parts.reduce((count, { files }) => count + files.length, 0);
  let out = false;
  return {
    text: (note, noteFiles) => {
      let place = noteFiles;
      // Pasted images are often all named alike, so their place in the message tells them apart.
      const label = ({ name }: { readonly name: string }) => {
        place += 1;
        return total + noteFiles === 1 ? name : `${name} (file ${place})`;
      };
      const named = parts.map((part) => ({ ...part, files: part.files.map(label) }));
      return askAnswerMessage(named, note);
    },
    attachments: async (messages) => {
      const upload = async ({ draft, files, adding }: (typeof parts)[number]) => {
        if (adding) throw new Error(messages(BLOCKED.adding));
        if (files.length === 0) return [];
        const ready = await sendableAttachments(ref.environmentId, draft, messages);
        if (ready.kind === "failed") throw new Error(ready.message ?? messages(BLOCKED.files));
        // One that looked like a repeat joined after the message named its files.
        if (ready.attachments.length !== files.length) throw new Error(messages(BLOCKED.adding));
        return files.map(({ id }) => {
          const at = ready.attachments.findIndex((attachment) => attachment.id === id);
          const uploaded = ready.uploaded[at];
          if (uploaded === undefined) throw new Error(messages(BLOCKED.files));
          return uploaded;
        });
      };
      try {
        return (await Promise.all(parts.map(upload))).flat();
      } catch (error) {
        const reason = error instanceof Error ? error.message : messages(BLOCKED.files);
        setAskProblem(key, reason);
        throw error;
      }
    },
    check: async () => {
      const blocked = await hold.check();
      if (blocked === null) return null;
      setAskProblem(key, BLOCKED[blocked]);
      return BLOCKED[blocked];
    },
    landed: (messageId) => {
      tryAsks(
        key,
        Object.fromEntries(
          parts.map(({ ask, answer, files }) => [
            askVersion(ask),
            { messageId, answer, files: files.length },
          ]),
        ),
      );
      return hold.landed(messageId);
    },
    sent: (messageId) => {
      out = true;
      clearSentPicks(key, asks);
      void hold.sent(messageId);
    },
    end: () => {
      for (const item of items) releaseBoardAnswer(item);
      if (!out) hold.release();
    },
  };
}
