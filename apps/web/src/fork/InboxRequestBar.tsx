import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { Button } from "~/components/ui/button";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";

import { useForkSettings } from "./forkSettings";
import {
  findInboxRequest,
  inboxNeedsRows,
  nextInboxAsk,
  type InboxEntry,
  type InboxRequestEntry,
  type InboxRequestKind,
} from "./inbox.logic";
import { InboxAskSteps } from "./InboxItemView";
import { inboxKeyActs } from "./inboxKeys";
import { inboxShortcutLabel, matchesInboxShortcut } from "./inboxShortcuts.logic";
import { Age } from "./InboxSidebar";
import { INBOX_PATH, inboxTabSearch, useInboxMode, useRouteInboxRequest } from "./inboxView";
import {
  useBackToInboxList,
  useInboxModel,
  useInboxStepKeys,
  useOpenInboxEntry,
  useSearchedInboxModel,
} from "./useInbox";

/** How a thread request's row and bar name what it asks for. */
export function useInboxRequestLabels(): Readonly<Record<InboxRequestKind, string>> {
  const gt = useGT();
  return {
    secret: gt({ context: "a thread waiting on the user to enter a secret" })`Asking for a secret`,
    link: gt({
      context: "a thread waiting on the user to link a machine",
    })`Asking to link a machine`,
    approval: gt({ context: "a thread waiting on the user's approval" })`Needs approval`,
    question: gt({
      context: "a thread waiting on the user's answer to its question",
    })`Has a question`,
    plan: gt({ context: "a thread waiting on the user to review its plan" })`Has a plan to review`,
    action: gt({ context: "a thread waiting on something only the user can do" })`Waiting on you`,
  };
}

const CARD_WAIT_MS = 5000;

// Where the open request sat among Needs you's rows while listed, for the row to open once it
// resolves. Kept outside the bar, which the thread's view remounts as the request settles.
let listedRequest: { readonly key: string; readonly rows: ReadonlyArray<InboxEntry> } | null = null;

/**
 * Scrolls the request's own pending card (by its id, or the actionable plan) into view once its
 * thread shows it, focusing its field, else the card or question toggle: never an answer a held
 * key would press. A card coming after a key or pointer press leaves focus there; the composer's
 * autofocus doesn't.
 */
function revealRequestCard(kind: InboxRequestKind, requestId: string | null): () => void {
  const selector =
    kind === "plan"
      ? '[data-proposed-plan="active"]'
      : requestId === null
        ? null
        : `[data-request-id="${CSS.escape(requestId)}"]`;
  // With no card of its own, the thread opens at its end as usual.
  if (selector === null) return () => {};
  let moved = false;
  const reveal = () => {
    const card = [...document.querySelectorAll<HTMLElement>(selector)].at(-1);
    if (card === undefined) return false;
    card.scrollIntoView({ block: "center" });
    if (moved) return true;
    const target = card.matches("[data-pending-user-input-toggle]")
      ? card
      : (card.querySelector<HTMLElement>("input:not([type=hidden]), textarea") ?? card);
    target.focus({ preventScroll: true });
    return true;
  };
  if (reveal()) return () => {};
  // A held key's repeats are the press that opened the request, not a new one.
  const onPress = (event: Event) => {
    if (!(event instanceof KeyboardEvent && event.repeat)) moved = true;
  };
  const observer = new MutationObserver(() => {
    if (reveal()) stop();
  });
  const timer = window.setTimeout(() => stop(), CARD_WAIT_MS);
  const stop = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    window.removeEventListener("keydown", onPress, true);
    window.removeEventListener("pointerdown", onPress, true);
  };
  window.addEventListener("keydown", onPress, true);
  window.addEventListener("pointerdown", onPress, true);
  observer.observe(document.body, { childList: true, subtree: true });
  return stop;
}

/**
 * Over a thread Needs you opened for its pending request: what it asks, where it sits in Needs
 * you with ↑ and ↓, and the way back (Escape too). Once the request resolves, anywhere, the next
 * row of Needs you opens, else its list. Null on any other route.
 */
export function InboxRequestBar() {
  const requestKey = useRouteInboxRequest();
  const inboxMode = useInboxMode();
  // Keyed, so each request opened puts its own card in front.
  return inboxMode && requestKey !== null ? (
    <InboxRequestBarShown key={requestKey} requestKey={requestKey} />
  ) : null;
}

function InboxRequestBarShown(props: { readonly requestKey: string }) {
  const gt = useGT();
  const labels = useInboxRequestLabels();
  const router = useRouter();
  const navigate = useNavigate();
  const model = useInboxModel(true);
  const searched = useSearchedInboxModel(model);
  useInboxStepKeys(searched);
  const openEntry = useOpenInboxEntry();
  const backToList = useBackToInboxList();
  const { inboxShortcuts } = useForkSettings();
  const entry = findInboxRequest(model, props.requestKey);
  const barRef = useRef<HTMLDivElement>(null);

  const rows = inboxNeedsRows(searched, Date.parse(`${useNowMinute()}:00.000Z`));
  const present = entry !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps Needs you's rows as they read while the request was listed, which the advance below reads after it leaves
  useLayoutEffect(() => {
    if (present) listedRequest = { key: props.requestKey, rows };
  });
  const advance = useStableCallback(() => {
    if (listedRequest?.key !== props.requestKey) return;
    const next = nextInboxAsk(listedRequest.rows, props.requestKey);
    listedRequest = null;
    if (router.state.location.search.inboxRequest !== props.requestKey) return;
    if (next === null) void navigate({ to: INBOX_PATH, search: inboxTabSearch("needs") });
    else void openEntry(next, "needs");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the request resolves in the thread or elsewhere, outside the Inbox; the next row of Needs you takes its place
  useEffect(() => {
    if (!present) advance();
  }, [advance, present]);

  const requestId = entry?.requestId ?? null;
  const kind = entry?.request ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- puts the request's pending card in front once its thread renders it
  useEffect(
    () => (kind === null ? undefined : revealRequestCard(kind, requestId)),
    [kind, requestId],
  );

  const onEscape = useStableCallback((event: KeyboardEvent) => {
    if (event.isComposing) return;
    if (!matchesInboxShortcut(event, inboxShortcuts, "back", navigator.platform)) return;
    const editorEscape =
      event.key === "Escape" &&
      event.target instanceof Element &&
      event.target.closest(".ProseMirror") !== null;
    if (event.defaultPrevented && !editorEscape) return;
    if (!inboxKeyActs(event, "back", inboxShortcuts, { router, surface: barRef.current })) return;
    event.preventDefault();
    backToList();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers Escape back to Needs you after the focused widget had its turn
  useEffect(() => {
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [onEscape]);

  const backLabel = inboxShortcutLabel(inboxShortcuts, "back", navigator.platform);
  return (
    <div
      ref={barRef}
      data-inbox-request-bar
      role="region"
      aria-label={gt`Waiting on you`}
      className="shrink-0 border-border border-b bg-background py-1.5 ps-(--chat-lane-inset-start) pe-(--chat-lane-inset-end) text-sm"
    >
      {/* In the timeline's lane, clear of the thread panel floating at its right. */}
      <div className="chat-content-lane flex flex-wrap items-center gap-x-2 gap-y-1 px-4">
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={gt`Back to Needs you`}
          title={backLabel === null ? undefined : gt`Back to Needs you (${{ key: backLabel }})`}
          onClick={backToList}
        >
          <ArrowLeftIcon />
          {gt({ context: "inbox tab of asks waiting on the user" })`Needs you`}
        </Button>
        {entry === null ? null : <InboxRequestSummary entry={entry} labels={labels} />}
        <span className="ms-auto">
          <InboxAskSteps itemKey={props.requestKey} />
        </span>
      </div>
    </div>
  );
}

function InboxRequestSummary(props: {
  readonly entry: InboxRequestEntry;
  readonly labels: Readonly<Record<InboxRequestKind, string>>;
}) {
  const { entry } = props;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1.5">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
      <span className="shrink-0 font-medium">{props.labels[entry.request]}</span>
      {entry.title === null ? null : (
        <span className="min-w-0 truncate text-muted-foreground">{entry.title}</span>
      )}
      {entry.at === null ? null : (
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          <Age at={entry.at} />
        </span>
      )}
    </span>
  );
}
