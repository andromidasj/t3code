import { MessageId, type AssistantCitation } from "@t3tools/contracts";
import type { useNavigate } from "@tanstack/react-router";
import { getMessages, msg } from "gt-react";

import { observeAssistantCitationCommentSource } from "~/components/chat/AssistantCitationSource";
import { toastManager } from "~/components/ui/toast";
import { resolveAssistantCitationRange } from "~/lib/assistantTextSelection";
import { randomUUID } from "~/lib/utils";
import { isWorkspaceElementVisible } from "~/lib/workspaceFocus";

import { citedArtifact, openCitedArtifact } from "./artifactCitation";
import { ARTIFACTS_PATH, artifactLinkSearch } from "./artifactsView";
import { boardItemKey, type BoardItemRow } from "./board.logic";
import { readLatestBoardSnapshot } from "./boardData";
import { deskSourceSlug } from "./boardDiscovery";
import { resolveBoardAsk, type BoardAskRef } from "./boardLinks";
import { BOARD_PATH } from "./boardNavigation";
import { openBoardPanel } from "./boardPanelStore";
import { INBOX_PATH, readBoardPagesMode, type InboxPageSearch } from "./inboxView";

/**
 * A quote from an ask is an ordinary citation of the thread its answers go to, whose message id
 * names the ask instead: `board-ask:<its desk's machine>/<desk>/<item id>`, as a Board link names
 * one, so it means the same ask on every client and needs nothing from the server.
 */
const ASK_MESSAGE_PREFIX = "board-ask:";

export const askCitationMessageId = ({ desk, item }: Pick<BoardItemRow, "desk" | "item">) =>
  MessageId.make(
    ASK_MESSAGE_PREFIX +
      [desk.environmentId ?? "", deskSourceSlug(desk), item.id].map(encodeURIComponent).join("/"),
  );

/** The ask a citation quotes, or null for a quote of a message. */
export function citedAsk(citation: Pick<AssistantCitation, "messageId">): BoardAskRef | null {
  if (!citation.messageId.startsWith(ASK_MESSAGE_PREFIX)) return null;
  const parts = citation.messageId.slice(ASK_MESSAGE_PREFIX.length).split("/");
  if (parts.length !== 3) return null;
  try {
    const [environmentId = "", deskSlug = "", itemId = ""] = parts.map(decodeURIComponent);
    return deskSlug === "" || itemId === ""
      ? null
      : {
          key: boardItemKey(deskSlug, itemId),
          environmentId: environmentId === "" ? null : environmentId,
        };
  } catch {
    return null;
  }
}

/** The Inbox page's search that finds a cited ask, open or closed, wherever the Inbox lists it. */
const citedAskSearch = (ask: BoardAskRef): InboxPageSearch => ({
  inboxFind: ask.key,
  ...(ask.environmentId === null ? {} : { inboxFindIn: ask.environmentId }),
});

/** Where a quote of an ask or an artifact links, or null for a quote of a message. */
export function citedPlace(citation: Pick<AssistantCitation, "messageId">) {
  const artifact = citedArtifact(citation);
  if (artifact !== null) return { to: ARTIFACTS_PATH, search: artifactLinkSearch(artifact) };
  const ask = citedAsk(citation);
  return ask === null ? null : { to: INBOX_PATH, search: citedAskSearch(ask) };
}

const CITED_TEXT_SHOWN_MS = 2_000;
const flat = (text: string | null) => (text ?? "").replace(/\s+/g, " ");

/** Brings the quote into view on its ask's card, opening the fold it is in, if the card shows. */
function revealOnShownAsk(citation: AssistantCitation): boolean {
  const card = [...document.querySelectorAll<HTMLElement>("[data-ask-message]")].find(
    (node) => node.dataset.askMessage === citation.messageId && isWorkspaceElementVisible(node),
  );
  if (card === undefined) return false;
  // Focus first: an ask under its thread's conversation holds its place until focus is in it.
  card.focus({ preventScroll: true });
  let range = resolveAssistantCitationRange(card, citation);
  if (range === null) {
    for (const fold of card.querySelectorAll<HTMLDetailsElement>("details[data-ask-fold]")) {
      if (flat(fold.textContent).includes(flat(citation.text).trim())) fold.open = true;
    }
    range = resolveAssistantCitationRange(card, citation);
  }
  if (range === null) {
    card.scrollIntoView({ block: "start" });
    return true;
  }
  const quoted = range.startContainer.parentElement;
  quoted
    ?.closest("[data-ask-clamp]")
    ?.querySelector<HTMLElement>(':scope > button[aria-expanded="false"]')
    ?.click();
  quoted?.scrollIntoView({ block: "center" });
  const stop = observeAssistantCitationCommentSource({
    anchor: { source: card, range, viewport: card },
    citation,
    onUnavailable: () => {},
  });
  setTimeout(stop, CITED_TEXT_SHOWN_MS);
  return true;
}

/**
 * Goes to the ask a clicked quote is from: on its card where that shows, else through the Inbox,
 * or its item on the Board outside Inbox mode; or to the artifact's version. False for a quote of a
 * message.
 */
export function openForkCitation(
  navigate: ReturnType<typeof useNavigate>,
  citation: AssistantCitation,
): boolean {
  if (openCitedArtifact(navigate, citation)) return true;
  const ask = citedAsk(citation);
  if (ask === null) return false;
  if (revealOnShownAsk(citation)) return true;
  if (readBoardPagesMode()) {
    openBoardPanel({
      kind: "item",
      key: resolveBoardAsk(readLatestBoardSnapshot(), ask) ?? ask.key,
    });
    void navigate({ to: BOARD_PATH });
    return true;
  }
  void navigate({
    to: INBOX_PATH,
    search: citedAskSearch(ask),
    state: { assistantCitationActivation: randomUUID() },
  });
  return true;
}

/** Says the ask a way in names can't be looked up now: its Board didn't read. */
export async function toastAskUnread(): Promise<void> {
  const m = await getMessages();
  toastManager.add({
    type: "warning",
    title: m(msg("Couldn't open this ask")),
    description: m(msg("The board it's on can't be read right now.")),
  });
}

/** Says an ask a quote (`quoted`) or a link names is neither open nor recently closed. */
export async function toastAskGone(quoted: boolean): Promise<void> {
  const m = await getMessages();
  toastManager.add({
    type: "warning",
    title: quoted ? m(msg("The cited ask is unavailable")) : m(msg("This ask is unavailable")),
    description: quoted
      ? m(msg("It may have been removed. The selected text is still saved in your citation."))
      : m(msg("It may have been removed, or closed more than 7 days ago.")),
  });
}
