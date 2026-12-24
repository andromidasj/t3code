import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import {
  composerDraftHasNonPromptContent,
  composerDraftHasUserContent,
  queuedRunEditDraftId,
  useComposerDraftStore,
  type DraftId,
} from "~/composerDraftStore";
import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { readThreadShell } from "~/state/entities";

/** Where the Board's reply field, and an ask's card alone, keep what is typed for an item. */
export const REPLY_DRAFT_KEY = "t3code:fork:board-reply:";
export const ReplyDraft = Schema.NullOr(Schema.String);

const saveReply = (itemKey: string, text: string | null) =>
  writeLocalStorageValue(REPLY_DRAFT_KEY + itemKey, text, null, ReplyDraft);

const hasWords = (prompt: string) =>
  replaceComposerContextReferences(prompt, () => "").trim() !== "";

/** A prompt as the reply field takes it, a chip read as its label, and the chips on their own. */
function splitPrompt(prompt: string) {
  const chips: string[] = [];
  const text = replaceComposerContextReferences(prompt, (reference) => {
    chips.push(reference.source);
    return reference.kind === "image" ? "" : reference.label;
  }).trim();
  return { text, chips: chips.join(" ") };
}

/** Where `label` stands in `text` as words of its own, else -1. */
function findLabel(text: string, label: string) {
  for (let at = text.indexOf(label); at >= 0; at = text.indexOf(label, at + 1)) {
    const around = [text.slice(0, at).at(-1), text[at + label.length]];
    if (!around.some((char) => char !== undefined && /[\p{L}\p{N}_]/u.test(char))) return at;
  }
  return -1;
}

/** Undoes splitPrompt: each chip back over its label, in front when the text no longer has it. */
function joinPrompt(text: string, chips: string) {
  const loose: string[] = [];
  let joined = "";
  let rest = text;
  for (const { kind, label, source } of collectComposerContextReferences(chips)) {
    const at = kind === "image" || label === "" ? -1 : findLabel(rest, label);
    if (at < 0) {
      loose.push(source);
      continue;
    }
    joined += rest.slice(0, at) + source;
    rest = rest.slice(at + label.length);
  }
  return [...loose, joined + rest].join(" ");
}

/**
 * Brings what is typed for an ask to where it opens now: over `thread`, or its card alone (null).
 * Each thread keeps a draft of its own per ask, so one typed before the ask moved would be out of
 * view. It stays put when the new place has text of its own or isn't a thread this client holds.
 * The card's field takes only text: attachments wait (`left`) until it is over a thread again.
 */
function bringInboxReply(itemKey: string, thread: ScopedThreadRef | null) {
  const store = useComposerDraftStore.getState();
  const drafts = store.draftsByThreadKey;
  const saved = readLocalStorageValue(REPLY_DRAFT_KEY + itemKey, null, ReplyDraft);
  const here = thread === null ? null : queuedRunEditDraftId(thread, `inbox:${itemKey}`);
  const suffix = `:${encodeURIComponent(`inbox:${itemKey}`)}`;
  const others = Object.keys(drafts).filter(
    (key) => key !== here && key.endsWith(suffix) && composerDraftHasUserContent(drafts[key]),
  ) as DraftId[];
  const elsewhere = others.find((key) => hasWords(drafts[key]!.prompt)) ?? others[0];
  const typed = elsewhere === undefined ? "" : drafts[elsewhere]!.prompt;
  const nothing = { moved: false, left: false };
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
  const shell = readThreadShell(thread);
  if (!shell || shell.deletedAt || hasWords(drafts[here]?.prompt ?? "")) return nothing;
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
