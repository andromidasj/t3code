import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { toastManager } from "~/components/ui/toast";
import {
  composerDraftHasNonPromptContent,
  composerDraftHasUserContent,
  queuedRunEditDraftId,
  useComposerDraftStore,
  type DraftId,
} from "~/composerDraftStore";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  readThreadShell,
  useHiddenThreadKeys,
  useQuietThreadShellSelector,
} from "~/state/entities";
import { environmentThreadShells } from "~/state/threads";

import type { BoardItemRow } from "./board.logic";
import { findBoardSentAnswer, readBoardSentAnswers } from "./boardSentAnswers";
import { sharedResult } from "./sharedResult";

/** Where the Board's reply field, and an ask's card alone, keep what is typed for an item. */
export const REPLY_DRAFT_KEY = "t3code:fork:board-reply:";
export const ReplyDraft = Schema.NullOr(Schema.String);

const saveReply = (itemKey: string, text: string | null) =>
  writeLocalStorageValue(REPLY_DRAFT_KEY + itemKey, text, null, ReplyDraft);

const hasWords = (prompt: string) =>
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
  const find = (label: string, asWord: boolean) => {
    for (let start = text.indexOf(label); start >= 0; start = text.indexOf(label, start + 1)) {
      const end = start + label.length;
      if (placed.some((other) => start < other.end && other.start < end)) continue;
      const around = `${text.slice(0, start).at(-1) ?? ""}${text[end] ?? ""}`;
      if (!asWord || !/[\p{L}\p{N}_]/u.test(around)) return { start, end };
    }
    return null;
  };
  // Longest first, so a label that is part of another can't take its place.
  const byLength = references.toSorted((a, b) => b.label.length - a.label.length);
  const loose = new Set(references);
  for (const reference of byLength) {
    const { label, source } = reference;
    const at = find(label, true) ?? find(label, false);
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
  return [...[...loose].map(({ source }) => source), joined + text.slice(from)].join(" ");
}

/** An ask's own part of its composer drafts' keys, one draft per thread it opened over. */
const askDraftSuffix = (itemKey: string) => encodeURIComponent(`inbox:${itemKey}`);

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
  const onCard = useLocalStorage(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft)[0] !== null;
  return overThread || onCard;
}

/**
 * Brings what is typed for an ask to where it opens now: over `thread`, or its card alone (null).
 * Each thread keeps a draft of its own per ask, so one typed before the ask moved would be out of
 * view. It stays put when the new place has text of its own or isn't a thread this client holds.
 * The card's field takes only text: attachments wait (`left`) until it is over a thread again.
 */
function bringInboxReply(itemKey: string, target: ScopedThreadRef | null) {
  const nothing = { moved: false, left: false };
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
  const saved = readLocalStorageValue(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft);
  const here = thread === null ? null : queuedRunEditDraftId(thread, `inbox:${itemKey}`);
  const suffix = `:${askDraftSuffix(itemKey)}`;
  const others = Object.keys(drafts).filter(
    (key) => key !== here && key.endsWith(suffix) && composerDraftHasUserContent(drafts[key]),
  ) as DraftId[];
  const elsewhere = others.find((key) => hasWords(drafts[key]!.prompt)) ?? others[0];
  const typed = elsewhere === undefined ? "" : drafts[elsewhere]!.prompt;
  if (thread === null || here === null) {
    if (saved !== null || elsewhere === undefined) return nothing;
    const moved = hasWords(typed);
    if (moved) {
      const { text, chips } = splitPrompt(typed);
      saveReply(itemKey, text);
      store.setPrompt(elsewhere, chips);
    }
    return { moved, left: composerDraftHasNonPromptContent(drafts[elsewhere]) };
  }
  if (hasWords(drafts[here]?.prompt ?? "")) return nothing;
  if (elsewhere !== undefined && !composerDraftHasUserContent(drafts[here])) {
    store.moveComposerContent(elsewhere, here);
    if (hasWords(typed)) return nothing;
  }
  if (saved !== null) {
    const chips = useComposerDraftStore.getState().draftsByThreadKey[here]?.prompt ?? "";
    store.setPrompt(here, joinPrompt(saved, chips));
    saveReply(itemKey, null);
  }
  return nothing;
}

/** bringInboxReply, saying so when attachments stay behind; `changed` when the user just moved the ask. */
export function useBringInboxReply() {
  const gt = useGT();
  return useStableCallback(
    (itemKey: string, thread: ScopedThreadRef | null, changed: boolean = false) => {
      const { moved, left } = bringInboxReply(itemKey, thread);
      if (!left || !(moved || changed)) return;
      toastManager.add({
        type: "info",
        title: gt`Attachments stay with the thread. A new thread takes only text here.`,
      });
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
    if (findBoardSentAnswer(readBoardSentAnswers(), row.key, row.item) === null) {
      bringReply(row.key, thread);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves a stored draft once its thread loads, which no handler sees
  useEffect(() => {
    if (place !== null) bringHere();
  }, [bringHere, place]);
}
