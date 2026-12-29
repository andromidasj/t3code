import {
  type ComposerContextReference,
  ensureInlineContextReferences,
} from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import * as Schema from "effect/Schema";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { serializeComposerImages } from "~/components/chat/composerImagePersistence";
import { pendingDraftWork } from "~/components/chat/pendingDraftWork";
import {
  movePreparingComposerImagesToThread,
  preparingComposerImageTargets,
} from "~/components/chat/preparingComposerImages";
import { toastManager } from "~/components/ui/toast";
import {
  composerDraftHasNonPromptContent,
  composerDraftHasUserContent,
  composerTargetKey,
  DraftId,
  queuedRunEditDraftId,
  useComposerDraftStore,
  type ComposerThreadTarget,
} from "~/composerDraftStore";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { fileContextReference } from "~/lib/composerContextRecords";
import { countDraftAttachments, moveDraftAttachments } from "~/questionAttachments";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  readThreadShell,
  useHiddenThreadKeys,
  useQuietThreadShellSelector,
} from "~/state/entities";
import { environmentThreadShells } from "~/state/threads";

import type { BoardItemRow } from "./board.logic";
import { boardAnswerSending } from "./boardAnswerSend";
import { findBoardSentAnswer, readBoardSentAnswers } from "./boardSentAnswers";
import { rememberAnswerPlace } from "./frontDeskStore";
import { sharedResult } from "./sharedResult";

/** Where the Board's reply field, and an ask's card alone, keep what is typed for an item. */
export const REPLY_DRAFT_KEY = "t3code:fork:board-reply:";
export const ReplyDraft = Schema.NullOr(Schema.String);

/**
 * That field's attachments: a composer draft of the ask's own, whichever machine the answer goes
 * to. Its prompt holds only the chips of files that came from a thread, for when they go back.
 * No colon, or the draft store would read a thread out of it.
 */
export const replyAttachmentsDraftId = (itemKey: string) =>
  DraftId.make(`fork-board-reply-${encodeURIComponent(itemKey)}`);

/** Saves the field's images as data URLs for a reload, whether or not its card still shows. */
export async function saveReplyImages(target: ComposerThreadTarget): Promise<void> {
  const { appendPersistedAttachments, getComposerDraft } = useComposerDraftStore.getState();
  const draft = getComposerDraft(target);
  if (!draft || draft.images.length === 0) return;
  const saved = await serializeComposerImages(draft.images, draft.persistedAttachments);
  await appendPersistedAttachments(target, draft.images, saved);
}

/**
 * Moves a draft's files and images to another, as many as its message has room for, chips and all;
 * true when some had none. A preview annotation's screenshot stays with it.
 */
function moveAttachments(from: DraftId, to: ComposerThreadTarget): boolean {
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(from);
  const annotations = new Set(draft?.previewAnnotations.map(({ id }) => id));
  const images = draft?.images.filter(({ id }) => !annotations.has(id)) ?? [];
  const held = [...images, ...(draft?.files ?? [])];
  const room = Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - countDraftAttachments(to));
  const moving = held.slice(0, room);
  moveDraftAttachments(from, to, new Set(moving.map(({ id }) => id)), { allowDuplicates: true });
  movePreparingComposerImagesToThread(composerTargetKey(from), to);
  const moved = new Set<string>(
    moving.map(({ type, id }) => toKindScopedComposerContextId(type, id)),
  );
  const chips: ComposerContextReference[] = [];
  const prompt = replaceComposerContextReferences(draft?.prompt ?? "", (chip) => {
    if (!moved.has(chip.contextId)) return chip.source;
    chips.push(chip);
    return "";
  });
  if (chips.length > 0) store.setPrompt(from, prompt.trim());
  // A composer drops a file its text doesn't name at the next edit.
  const files = moving.filter((attachment) => attachment.type === "file");
  const named = [...chips, ...files.map(fileContextReference)];
  if (named.length > 0) {
    const text = store.getComposerDraft(to)?.prompt ?? "";
    store.setPrompt(to, ensureInlineContextReferences(text, named));
  }
  return held.length > room;
}

/** Moves the reply field's attachments to a message being written; true when some had no room. */
export const moveReplyAttachments = (itemKey: string, to: ComposerThreadTarget): boolean =>
  moveAttachments(replyAttachmentsDraftId(itemKey), to);

/** Says that a message had no room for every file that was to come along. */
export function toastMessageFull(gt: ReturnType<typeof useGT>) {
  toastManager.add({
    type: "info",
    title: gt`A message takes up to ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files. The rest stay where they were.`,
  });
}

/** Kept for this session even when the browser's storage is full, which attached images can do. */
export const saveReply = (itemKey: string, text: string | null) =>
  writeLocalStorageValue(REPLY_DRAFT_KEY + itemKey, text, null, ReplyDraft, { keepRejected: true });

/** Whether a text says anything besides its chips. */
export const hasWords = (prompt: string) =>
  replaceComposerContextReferences(prompt, () => "").trim() !== "";

/** A prompt as the reply field takes it, a chip read as its label, and the chips on their own. */
function splitPrompt(prompt: string) {
  const chips = collectComposerContextReferences(prompt).map(({ source }) => source);
  const text = replaceComposerContextReferences(prompt, ({ label }) => label).trim();
  return { text, chips: chips.join(" ") };
}

/** Undoes splitPrompt: each chip back over its label, in front when the text no longer has it. */
function joinPrompt(text: string, chips: string) {
  const references = collectComposerContextReferences(chips);
  const placed: Array<{ source: string; start: number; end: number }> = [];
  // A chip in a code block is only text, so a name there stays as it is.
  const readsAt = (chip: { contextId: string; source: string }, start: number, end: number) =>
    collectComposerContextReferences(text.slice(0, start) + chip.source + text.slice(end)).some(
      ({ contextId }) => contextId === chip.contextId,
    );
  const find = (chip: (typeof references)[number], asWord: boolean) => {
    const { label } = chip;
    for (let start = text.indexOf(label); start >= 0; start = text.indexOf(label, start + 1)) {
      const end = start + label.length;
      if (placed.some((other) => start < other.end && other.start < end)) continue;
      const around = `${text.slice(0, start).at(-1) ?? ""}${text[end] ?? ""}`;
      if (asWord && /[\p{L}\p{N}_]/u.test(around)) continue;
      if (readsAt(chip, start, end)) return { start, end };
    }
    return null;
  };
  // Longest first, so a label that is part of another can't take its place.
  const byLength = references.toSorted((a, b) => b.label.length - a.label.length);
  const loose = new Set(references);
  for (const reference of byLength) {
    const { source } = reference;
    const at = find(reference, true) ?? find(reference, false);
    if (at === null) continue;
    placed.push({ source, ...at });
    loose.delete(reference);
  }
  let joined = "";
  let from = 0;
  for (const { source, start, end } of placed.toSorted((a, b) => a.start - b.start)) {
    joined += text.slice(from, start) + source;
    from = end;
  }
  joined += text.slice(from);
  // On a code fence's own line a chip would undo the fence.
  const gap = /^\s*(?:```|~~~)/.test(joined) ? "\n" : " ";
  const front = [...loose].map(({ source }) => source).join(" ");
  return front === "" ? joined : front + gap + joined;
}

/** What an ask's own reply field holds, text and files, as one composer draft to move elsewhere. */
export function replyFieldDraft(itemKey: string): DraftId {
  const draftId = replyAttachmentsDraftId(itemKey);
  const saved = readLocalStorageValue(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft);
  if (saved !== null) {
    const { getComposerDraft, setPrompt } = useComposerDraftStore.getState();
    setPrompt(draftId, joinPrompt(saved, getComposerDraft(draftId)?.prompt ?? ""));
    saveReply(itemKey, null);
  }
  return draftId;
}

/** An ask's own part of its composer drafts' keys, one draft per thread it opened over. */
const askDraftSuffix = (itemKey: string) => encodeURIComponent(`inbox:${itemKey}`);

/** The composer drafts holding anything for an ask, one per thread it opened over. */
export function askDraftKeys(itemKey: string): DraftId[] {
  const drafts = useComposerDraftStore.getState().draftsByThreadKey;
  const written = Object.keys(drafts).filter((key) => composerDraftHasUserContent(drafts[key]));
  // An image still compressing is in no draft yet.
  return [...new Set([...written, ...preparingComposerImageTargets()])].filter((key) =>
    key.endsWith(`:${askDraftSuffix(itemKey)}`),
  ) as DraftId[];
}

const askDraftSuffixes = sharedResult(
  (drafts: ReturnType<typeof useComposerDraftStore.getState>["draftsByThreadKey"]) =>
    new Set(
      Object.keys(drafts)
        .filter((key) => composerDraftHasUserContent(drafts[key]))
        .map((key) => key.slice(key.lastIndexOf(":") + 1)),
    ),
);

/**
 * Whether an answer is typed for the ask on this device, over any thread or on its card alone:
 * opening it brings the answer to where it shows (bringInboxReply).
 */
export function useHasInboxReply(itemKey: string): boolean {
  const overThread = useComposerDraftStore((state) =>
    askDraftSuffixes(state.draftsByThreadKey).has(askDraftSuffix(itemKey)),
  );
  const attached = useComposerDraftStore((state) =>
    composerDraftHasUserContent(state.draftsByThreadKey[replyAttachmentsDraftId(itemKey)]),
  );
  const onCard = useLocalStorage(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft)[0] !== null;
  return overThread || attached || onCard;
}

/** Lets go of where an ask's answer was going once it is sent, unless more was typed since. */
export function releaseSentAnswerPlace(itemKey: string): void {
  const draft = useComposerDraftStore.getState().getComposerDraft(replyAttachmentsDraftId(itemKey));
  if (
    askDraftKeys(itemKey).length === 0 &&
    !composerDraftHasUserContent(draft) &&
    readLocalStorageValue(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft) === null
  ) {
    rememberAnswerPlace(itemKey, null);
  }
}

/**
 * Brings what is typed or attached for an ask to where it opens now: over `thread`, or its card
 * alone (null). It stays put when the new place has text of its own or isn't a thread this client
 * holds, which `kept` tells. The card takes only text and files: other `context` waits for a
 * thread, as do files past what a message takes (`full`).
 */
function bringInboxReply(itemKey: string, target: ScopedThreadRef | null) {
  const nothing = { moved: false, context: false, full: false, kept: false };
  // What is going out can't also move on to a second message, nor what is still downloading move.
  const typedKeys = askDraftKeys(itemKey);
  if (boardAnswerSending(itemKey) || typedKeys.some((key) => pendingDraftWork.has(key)))
    return nothing;
  const shell = target === null ? null : readThreadShell(target);
  if (target !== null && shell === null) return nothing;
  // An ask over a thread that is deleted, or that the app hides, shows as its card alone.
  const gone =
    target === null ||
    shell?.deletedAt != null ||
    appAtomRegistry.get(environmentThreadShells.hiddenThreadKeysAtom).has(threadKey(target));
  const thread = gone ? null : target;
  const store = useComposerDraftStore.getState();
  const drafts = store.draftsByThreadKey;
  const promptOf = (key: DraftId) =>
    useComposerDraftStore.getState().draftsByThreadKey[key]?.prompt ?? "";
  const card = replyAttachmentsDraftId(itemKey);
  const saved = readLocalStorageValue(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft);
  const here = thread === null ? null : queuedRunEditDraftId(thread, `inbox:${itemKey}`);
  const others = typedKeys.filter((key) => key !== here);
  const elsewhere = others.find((key) => hasWords(promptOf(key))) ?? others[0];
  const typed = elsewhere === undefined ? "" : promptOf(elsewhere);
  if (thread === null || here === null) {
    // Text stays where it is, attachments and all, while the card has text of its own.
    const moving = others.filter(
      (key) => (key === elsewhere && saved === null) || !hasWords(promptOf(key)),
    );
    let full = false;
    for (const key of moving) {
      full = moveAttachments(key, card) || full;
    }
    void saveReplyImages(card);
    const moved = saved === null && hasWords(typed);
    if (moved && elsewhere !== undefined) {
      saveReply(itemKey, splitPrompt(typed).text);
      store.setPrompt(elsewhere, splitPrompt(promptOf(elsewhere)).chips);
    }
    const left = useComposerDraftStore.getState().draftsByThreadKey;
    const context = moving.some((key) => composerDraftHasNonPromptContent(left[key]));
    return { moved, context, full, kept: others.some((key) => hasWords(promptOf(key))) };
  }
  if (elsewhere !== undefined && !composerDraftHasUserContent(drafts[here])) {
    store.moveComposerContent(elsewhere, here);
    movePreparingComposerImagesToThread(composerTargetKey(elsewhere), here);
  }
  if (saved !== null && hasWords(promptOf(here))) return { ...nothing, kept: true };
  const full = moveAttachments(card, here);
  if (saved !== null) {
    store.setPrompt(here, joinPrompt(saved, promptOf(here)));
    saveReply(itemKey, null);
  }
  const left = useComposerDraftStore.getState().draftsByThreadKey;
  const kept = others.some((key) => composerDraftHasUserContent(left[key]));
  return { moved: saved !== null, context: false, full, kept };
}

/** bringInboxReply, saying so when anything stays behind; `changed` when the user just moved the ask. */
export function useBringInboxReply() {
  const gt = useGT();
  return useStableCallback(
    (itemKey: string, thread: ScopedThreadRef | null, changed: boolean = false) => {
      const { moved, context, full, kept } = bringInboxReply(itemKey, thread);
      if (!moved && !changed) return;
      if (full) {
        toastMessageFull(gt);
      } else if (kept && changed) {
        toastManager.add({
          type: "info",
          title: gt`Another answer typed for this ask stays where it was, as one is already here.`,
        });
      } else if (context) {
        toastManager.add({
          type: "info",
          title: gt`Added context stays with the thread. A new thread takes only text and files here.`,
        });
      }
    },
  );
}

const shellState = (shell: EnvironmentThreadShell | null) =>
  shell === null ? "unknown" : shell.deletedAt == null ? "held" : "deleted";

/**
 * Brings `row`'s typed reply to where it shows, over `thread` or its card alone (null), once the
 * thread is loaded: useOpenInboxItem can't for an older one, nor for a reload or a link. Once per
 * opening, as a Board change must not move what is being typed.
 */
export function useInboxReplyHere(row: BoardItemRow | null, thread: ScopedThreadRef | null) {
  const state = useQuietThreadShellSelector(thread, shellState);
  const key = thread === null ? "" : threadKey(thread);
  const alone = useHiddenThreadKeys().has(key) || state === "deleted";
  const waiting = thread !== null && state === "unknown";
  const place = row === null || waiting ? null : `${row.key} ${alone ? "" : key}`;
  const bringReply = useBringInboxReply();
  const bringHere = useStableCallback(() => {
    if (row === null) return;
    // An answered ask's card takes no reply; over its thread, what waited is there to follow up.
    if (thread === null && findBoardSentAnswer(readBoardSentAnswers(), row.key, row.item) !== null)
      return;
    bringReply(row.key, thread);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves a stored draft once its thread loads, which no handler sees
  useEffect(() => {
    if (place !== null) bringHere();
  }, [bringHere, place]);
}
