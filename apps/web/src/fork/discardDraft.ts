import { composerTargetKey, type DraftId } from "~/composerDraftStore";
import { discardComposerDraft } from "~/lib/discardComposerDraft";
import { askBeforeDiscardingVoice } from "~/speech/voiceDiscardConfirm";
import { voiceInputSessionFor } from "~/speech/voiceInputSession";

/** Discarding an open draft also drops what is being dictated into it, so a long one asks first. */
export function discardDraftAskingFirst(draftId: DraftId) {
  // Only the sidebar discards drafts, and it lives in the main window.
  askBeforeDiscardingVoice(window, voiceInputSessionFor(composerTargetKey(draftId)), () =>
    discardComposerDraft(draftId),
  );
}
