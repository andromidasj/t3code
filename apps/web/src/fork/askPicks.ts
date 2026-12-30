import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, type useMessages } from "gt-react";

import { pendingDraftWork } from "~/components/chat/pendingDraftWork";
import { composerTargetKey } from "~/composerDraftStore";

import { askFilesItem, readAskFiles } from "./askFiles";
import { hasUnsureNote } from "./askNotes";
import {
  askPanelKey,
  noteSentAsks,
  readAskPanel,
  readAskWords,
  setAskProblem,
  tryAsks,
  useAskPanelStore,
} from "./askPanelStore";
import { holdAsks } from "./askSend";
import { releaseBoardAnswer, reserveBoardAnswer, sendableAttachments } from "./boardAnswerSend";
import { replyAttachmentsDraftId } from "./inboxReply";
import { readAsksToAnswer } from "./threadAskStore";
import { askAnswerMessage, askVersion, type AskNote } from "./threadAsks.logic";
import { readThreadsInboxSpace } from "./threadsInboxMode";

const BLOCKED = {
  changed: msg("The question changed or was answered elsewhere, so nothing was sent."),
  unread: msg("Couldn't check that the question is still open, so nothing was sent. Try again."),
  files: msg("The attached files couldn't be uploaded, so nothing was sent. Try again."),
  adding: msg(
    "A file was still being added, so nothing was sent. Check your files and send again.",
  ),
  edited: msg("Your answers changed after you pressed send, so nothing was sent. Send again."),
  held: msg("Your answers weren't sent. Send again in a moment."),
  unsure: msg("Still checking whether your last message arrived, so nothing was sent."),
};

type SendableAttachment = Extract<
  Awaited<ReturnType<typeof sendableAttachments>>,
  { readonly kind: "ready" }
>["uploaded"][number];

/** The thread's answers, taken for one message. */
export interface AskPicksSend {
  /** The message that carries them, and after them the message box's own. */
  readonly text: (note: AskNote | null) => string;
  /** Whether the message has room for that many files beside theirs; the panel says if not. */
  readonly roomFor: (files: number, messages: Messages) => boolean;
  /** Uploads their files; rejects unless all of them are up. */
  readonly attachments: (messages: Messages) => Promise<readonly SendableAttachment[]>;
  /**
   * Whether they may still go out as `messageId`, read from the conversation just before; the
   * panel says why not. Notes that they do, so an app that reloads meanwhile knows.
   */
  readonly check: (messageId: string) => Promise<boolean>;
  /** Whether they reached the conversation although their send failed; null when unread. */
  readonly landed: (messageId: string) => Promise<boolean | null>;
  readonly sent: (messageId: string) => void;
  /** Why the message didn't go out, shown beside the answers. */
  readonly fail: (reason: string) => void;
  /** Ends the send: picks that didn't go out show again. */
  readonly end: () => void;
}

type Messages = ReturnType<typeof useMessages>;

const readAnswers = (ref: ScopedThreadRef) => {
  const key = askPanelKey(ref);
  return readThreadsInboxSpace() === null ? [] : readAskPanel(key, readAsksToAnswer(key)).answers;
};

/** The thread's answers as they stand when a send is pressed; null with none. */
export function readAskPress(ref: ScopedThreadRef): string | null {
  const key = askPanelKey(ref);
  const answers = readAnswers(ref).map(({ ask, answer, inWords }) => {
    const version = askVersion(ask);
    const files = inWords ? readAskFiles(key, version).map(({ revision }) => revision) : [];
    return [version, answer, inWords, files];
  });
  return answers.length === 0 ? null : JSON.stringify(answers);
}

/** Whether the thread has an ask without an answer on its way. */
export const hasAskToAnswer = (ref: ScopedThreadRef): boolean =>
  readThreadsInboxSpace() !== null && readAsksToAnswer(askPanelKey(ref)).length > 0;

/**
 * Takes the thread's answers for one message, as they were at `press`: a send that waited, for
 * dictation or a file, never takes others. Null when it may not go out, which the panel explains.
 */
export function takeAskPicks(ref: ScopedThreadRef, press: string): AskPicksSend | null {
  const key = askPanelKey(ref);
  if (readAskPress(ref) !== press) {
    setAskProblem(key, BLOCKED.edited);
    return null;
  }
  // Sent again on their own, they could arrive without the message they went out with.
  if (hasUnsureNote(ref)) {
    setAskProblem(key, BLOCKED.unsure);
    return null;
  }
  const answers = readAnswers(ref);
  const asks = answers.map(({ ask }) => ask);
  const hold = holdAsks(ref, asks);
  if (hold === null) return null;
  setAskProblem(key, null);
  // The field for words lets no file come or go meanwhile.
  const items = asks.map((ask) => askFilesItem(key, askVersion(ask)));
  for (const item of items) reserveBoardAnswer(item);
  const parts = answers.map(({ ask, answer, inWords }, index) => {
    const draft = replyAttachmentsDraftId(items[index]!);
    return {
      ask,
      answer,
      inWords,
      draft,
      files: inWords ? readAskFiles(key, askVersion(ask)) : [],
      adding: inWords && pendingDraftWork.has(composerTargetKey(draft)),
    };
  });
  const total = parts.reduce((count, { files }) => count + files.length, 0);
  // Read as the message is out: a file still being prepared as it was taken has changed since.
  const carried = (messageId: string) =>
    Object.fromEntries(
      parts.map(({ ask, answer, inWords }) => {
        const version = askVersion(ask);
        const files = readAskFiles(key, version).map(({ revision }) => revision);
        return [
          version,
          {
            messageId,
            choice: inWords ? null : answer,
            words: inWords ? answer : readAskWords(key, version),
            files,
          },
        ];
      }),
    );
  let out = false;
  return {
    text: (note) => {
      const all = total + (note?.files.length ?? 0);
      let place = 0;
      // Pasted images are often all named alike, so their place in the message tells them apart.
      const label = ({ name }: { readonly name: string }) => {
        place += 1;
        return all === 1 ? name : `${name} (file ${place})`;
      };
      const said = parts.map((part) => ({ ...part, files: part.files.map(label) }));
      return askAnswerMessage(
        said,
        note === null ? null : { ...note, files: note.files.map((name) => label({ name })) },
      );
    },
    roomFor: (files, messages) => {
      const max = PROVIDER_SEND_TURN_MAX_ATTACHMENTS;
      if (total + files <= max) return true;
      setAskProblem(
        key,
        messages(
          msg`Your answers and message have ${{ count: total + files }} files together, and one message takes ${{ max }}. Nothing was sent.`,
        ),
      );
      return false;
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
      return (await Promise.all(parts.map(upload))).flat();
    },
    check: async (messageId) => {
      const blocked = await hold.check();
      if (blocked === null) tryAsks(key, carried(messageId));
      else setAskProblem(key, BLOCKED[blocked]);
      return blocked === null;
    },
    landed: hold.landed,
    sent: (messageId) => {
      out = true;
      noteSentAsks(key, carried(messageId));
      void hold.sent(messageId);
    },
    fail: (reason) => setAskProblem(key, reason),
    end: () => {
      for (const item of items) releaseBoardAnswer(item);
      if (out) return;
      hold.release();
      // The composer has its own reasons to hold a send back, not all of them shown.
      if (useAskPanelStore.getState()[key]?.problem == null) setAskProblem(key, BLOCKED.held);
    },
  };
}
