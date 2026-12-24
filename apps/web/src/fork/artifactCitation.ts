import { MessageId, type AssistantCitation, type ScopedThreadRef } from "@t3tools/contracts";
import type { useNavigate } from "@tanstack/react-router";

import { observeAssistantCitationCommentSource } from "~/components/chat/AssistantCitationSource";
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { resolveAssistantCitationRange } from "~/lib/assistantTextSelection";
import { readThreadShell } from "~/state/entities";

import { artifactKey, parseArtifactKey, type ArtifactLinkTarget } from "./artifactLinks";
import { openArtifactLink } from "./artifactsView";

/**
 * A quote from an artifact is an ordinary citation of the artifact's own thread, whose message id
 * names the version instead (as askCitationMessageId does an ask), so every client can open it.
 */
const ARTIFACT_MESSAGE_PREFIX = "board-artifact:";

export const artifactCitationMessageId = (target: ArtifactLinkTarget) =>
  MessageId.make(`${ARTIFACT_MESSAGE_PREFIX}${artifactKey(target)}/${target.version ?? ""}`);

/** The version a citation quotes, or null for a quote of anything else. */
export function citedArtifact(
  citation: Pick<AssistantCitation, "messageId">,
): ArtifactLinkTarget | null {
  if (!citation.messageId.startsWith(ARTIFACT_MESSAGE_PREFIX)) return null;
  const path = citation.messageId.slice(ARTIFACT_MESSAGE_PREFIX.length);
  const slash = path.lastIndexOf("/");
  const ref = parseArtifactKey(path.slice(0, slash));
  const version = Number(path.slice(slash + 1));
  return ref === null || !Number.isSafeInteger(version) || version < 1 ? null : { ...ref, version };
}

// The quote a click opens its version for, until the version's text shows it.
let quoteToShow: AssistantCitation | null = null;

/** Goes to the version a clicked quote is from; false for a quote of anything else. */
export function openCitedArtifact(
  navigate: ReturnType<typeof useNavigate>,
  citation: AssistantCitation,
): boolean {
  const target = citedArtifact(citation);
  if (target === null) return false;
  quoteToShow = citation;
  void openArtifactLink(navigate, target);
  return true;
}

const CITED_TEXT_SHOWN_MS = 2_000;

/** As a version's text opens for a clicked quote: brings the quote into view and marks it a while. */
export function showOpenedQuote(source: HTMLElement): void {
  const citation = quoteToShow;
  if (citation === null || citation.messageId !== source.dataset.assistantCitationSource) return;
  quoteToShow = null;
  const range = resolveAssistantCitationRange(source, citation);
  if (range === null) return;
  range.startContainer.parentElement?.scrollIntoView({ block: "center" });
  const stop = observeAssistantCitationCommentSource({
    anchor: { source, range, viewport: source },
    citation,
    onUnavailable: () => {},
  });
  setTimeout(stop, CITED_TEXT_SHOWN_MS);
}

/** Adds text to the message being written in a thread this client holds; false when it can't. */
export function addToThreadDraft(ref: ScopedThreadRef, text: string): boolean {
  const thread = readThreadShell(ref);
  const prompt = readComposerDraftPrompt(ref);
  if (!thread || thread.deletedAt || thread.archivedAt || prompt === null) return false;
  const gap = prompt === "" || /\s$/.test(prompt) ? "" : " ";
  useComposerDraftStore.getState().setPrompt(ref, `${prompt}${gap}${text} `);
  return true;
}
