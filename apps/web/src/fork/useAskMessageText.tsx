import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { use, useState, type ReactNode } from "react";

import type { AssistantCitationTarget } from "~/components/chat/AssistantCitationSource";
import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import { Button } from "~/components/ui/button";

import { mayHoldAsk, shrinkAsks } from "./askChat.logic";
import { panelFolded } from "./askPanel.logic";
import { askPanelKey, useAskPanelStore } from "./askPanelStore";
import { useAskOutcomes } from "./threadAskStore";
import { useThreadsInboxSpace } from "./threadsInboxMode";

/**
 * A bot's message, without repeating what the ask panel over the composer shows: an open ask is
 * its question alone and an answered one adds the answer, until the user wants the whole text or
 * something in it is looked for.
 */
export function useAskMessageText(input: {
  readonly text: string;
  readonly messageId: string;
  readonly threadRef: ScopedThreadRef | null;
  /** The place in the chat a link or Show in chat goes to. */
  readonly target: AssistantCitationTarget | null;
  readonly findActive: boolean;
}): { readonly text: string; readonly whole: boolean; readonly toggle: ReactNode } {
  const { text, messageId, target } = input;
  const gt = useGT();
  // An ordinary message watches no thread's asks.
  const threadRef = mayHoldAsk(text) ? input.threadRef : null;
  const outcomes = useAskOutcomes(threadRef);
  const inMode = useThreadsInboxSpace() !== null;
  const background = use(BackgroundThreadContext);
  const folded = useAskPanelStore(
    (all) => threadRef !== null && panelFolded(all[askPanelKey(threadRef)], outcomes),
  );
  const [expanded, setExpanded] = useState(false);
  const [arrived, setArrived] = useState<string | null>(null);
  // Arriving at the question opens it in full; the user can fold it again from there.
  const arriving = target?.citation.messageId === messageId ? target.key : null;
  if (arriving !== null && arriving !== arrived) {
    setArrived(arriving);
    setExpanded(true);
  }
  const shrunk =
    threadRef !== null && inMode && !background && !input.findActive
      ? shrinkAsks({ text, messageId, outcomes, panelOpen: !folded })
      : null;
  if (shrunk === null) return { text, whole: true, toggle: null };
  return {
    text: expanded ? text : shrunk.text,
    whole: expanded,
    toggle: (
      <Button
        size="xs"
        variant="ghost-muted"
        aria-expanded={expanded}
        data-testid="ask-message-toggle"
        data-scroll-anchor-ignore
        className="mt-0.5"
        onClick={() => setExpanded((value) => !value)}
      >
        {expanded
          ? gt`Show less`
          : shrunk.holdsOpen
            ? gt`Show reason and choices`
            : gt`Show full text`}
      </Button>
    ),
  };
}
