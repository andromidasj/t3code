import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { useNavigate } from "@tanstack/react-router";

import { observeAssistantCitationCommentSource } from "~/components/chat/AssistantCitationSource";
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { resolveAssistantCitationRange } from "~/lib/assistantTextSelection";
import { readThreadShell } from "~/state/entities";

import {
  formatArtifactLinkHref,
  parseArtifactLinkHref,
  type ArtifactLinkTarget,
} from "./artifactLinks";
import { ARTIFACTS_PATH, artifactLinkSearch, openArtifactLink } from "./artifactsView";

/**
 * A quote from an artifact is an ordinary citation of the artifact's own thread, whose message id
 * is the version's link instead, so every client can open it.
 */
export const artifactCitationMessageId = (target: ArtifactLinkTarget) =>
  MessageId.make(formatArtifactLinkHref(target));

/** The version a citation quotes, or null for a quote of anything else. */
const citedArtifact = (citation: Pick<AssistantCitation, "messageId">) =>
  parseArtifactLinkHref(citation.messageId);

/** Where a quote of an artifact links, or null for a quote of anything else. */
export function citedArtifactPlace(citation: Pick<AssistantCitation, "messageId">) {
  const target = citedArtifact(citation);
  return target === null ? null : { to: ARTIFACTS_PATH, search: artifactLinkSearch(target) };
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

/** Brings a quote into view in what it is from, and marks it a while. */
function showCitedRange(source: HTMLElement, range: Range, citation: AssistantCitation): void {
  range.startContainer.parentElement?.scrollIntoView({ block: "center" });
  const stop = observeAssistantCitationCommentSource({
    anchor: { source, range, viewport: source },
    citation,
    onUnavailable: () => {},
  });
  setTimeout(stop, CITED_TEXT_SHOWN_MS);
}

/** As a version's text opens for a clicked quote: shows the quote in it. */
export function showOpenedQuote(source: HTMLElement): void {
  const citation = quoteToShow;
  if (citation === null || citation.messageId !== source.dataset.assistantCitationSource) return;
  quoteToShow = null;
  const range = resolveAssistantCitationRange(source, citation);
  if (range !== null) showCitedRange(source, range, citation);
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
