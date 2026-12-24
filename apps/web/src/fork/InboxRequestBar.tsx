import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadShell } from "~/state/entities";

import { useForkSettings } from "./forkSettings";
import {
  findInboxRequest,
  inboxNeedsRows,
  inboxThreadRequest,
  nextInboxAsk,
  type InboxItemEntry,
  type InboxRequestEntry,
  type InboxRequestKind,
} from "./inbox.logic";
import { InboxDetailToolbar } from "./InboxDetailToolbar";
import { InboxAskSteps } from "./InboxItemView";
import { inboxKeyActs } from "./inboxKeys";
import { useInboxRequestThread } from "./inboxRequests";
import { dropSecondPress } from "./inboxSecondPress";
import { sidebarThreadKey } from "./sidebarHierarchy";
import { openPillRequest } from "./statusPill";
import { matchesInboxShortcut } from "./inboxShortcuts.logic";
import { Age } from "./InboxSidebar";
import {
  INBOX_PATH,
  inboxTabSearch,
  readActiveSpaceViewKey,
  useActiveSpaceViewKey,
} from "./inboxView";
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

const NO_INPUTS: never[] = [];

/**
 * The requests the composer acts on in the Inbox's own view of a thread request (`enabled`): only
 * the thread's current one, as the bar and Needs you read it, so a typed redirect declines that
 * approval alone, and an older approval or secret keeps the composer from asking a newer question
 * meanwhile. Elsewhere, an embedded or popped-out chat included, all of them.
 */
export function useInboxRequestComposerRequests<
  A extends { readonly requestId: string },
  Q extends { readonly requestId: string },
>(
  enabled: boolean,
  requests: { readonly approvals: A[]; readonly activeApproval: A | null; readonly inputs: Q[] },
): { readonly approvals: A[]; readonly activeApproval: A | null; readonly inputs: Q[] } {
  const thread = useInboxRequestThread();
  const current = thread === null ? null : (inboxThreadRequest(thread)?.requestId ?? null);
  if (!enabled || current === null) return requests;
  const shown = (request: { readonly requestId: string }) => request.requestId === current;
  const approvals = requests.approvals.filter(shown);
  const firstInput = requests.inputs[0];
  return {
    approvals: approvals.length === requests.approvals.length ? requests.approvals : approvals,
    activeApproval: approvals[0] ?? null,
    inputs: firstInput === undefined || shown(firstInput) ? requests.inputs : NO_INPUTS,
  };
}

const CARD_WAIT_MS = 5000;

// The open request as this route last listed it in its Space, with Needs you's rows then, for the
// row to open once it resolves. Kept outside the bar, which the thread's view can remount as the
// request settles; leaving the route forgets it, so Back to it never advances.
let listedRequest: {
  readonly key: string;
  readonly spaceId: string | null;
  readonly rows: ReadonlyArray<InboxItemEntry | InboxRequestEntry>;
} | null = null;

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
    // In the status pill it is on screen already, but for the pill's own scroll.
    card.scrollIntoView({ block: card.closest("[data-status-pill]") ? "nearest" : "center" });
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
 * row of Needs you opens, else its list, which also replaces a route to one no longer listed.
 */
export function InboxRequestBar(props: {
  readonly requestKey: string;
  /** The request's thread, which the chat under the bar shows. */
  readonly threadRef: ScopedThreadRef;
}) {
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

  const spaceId = useActiveSpaceViewKey();
  const threadKey = scopedThreadKey(props.threadRef);
  const threadLoaded = useThreadShell(props.threadRef) !== null;
  const rows = inboxNeedsRows(searched, Date.parse(`${useNowMinute()}:00.000Z`));
  const present = entry !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps Needs you's rows as they read while the request was listed, which the advance below reads after it leaves
  useLayoutEffect(() => {
    if (present) listedRequest = { key: props.requestKey, spaceId, rows };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forgets the listed request once its route is left (Escape, a step, Back), so coming back to it never advances
  useEffect(
    () => () => {
      const left = router.state.location.search.inboxRequest !== props.requestKey;
      if (left && listedRequest?.key === props.requestKey) listedRequest = null;
    },
    [router, props.requestKey],
  );
  // Seen pending in this Space, then gone: the next row still listed opens in its place, replacing
  // it in history. Unlisted otherwise (Back or a link to a resolved one, another Space's after a
  // switch), Needs you's list replaces it once the thread has loaded, opening nothing.
  const settle = useStableCallback(() => {
    if (router.state.location.search.inboxRequest !== props.requestKey) return;
    const listed = listedRequest?.key === props.requestKey ? listedRequest : null;
    if (listed === null && !threadLoaded) return;
    listedRequest = null;
    const current = new Map(rows.map((row) => [row.key, row]));
    // The thread's next request opens first, staying on the thread, before the next row; a
    // search governs only the rows between threads.
    const sameThread = model.requests.find(
      (row) => row.key !== props.requestKey && sidebarThreadKey(row.thread) === threadKey,
    );
    if (
      sameThread !== undefined &&
      (listed === null || listed.spaceId === readActiveSpaceViewKey())
    ) {
      dropSecondPress();
      void openEntry(sameThread, "needs", { replace: true });
      return;
    }
    const next =
      listed === null || listed.spaceId !== readActiveSpaceViewKey()
        ? null
        : nextInboxAsk(
            listed.rows.filter((row) => row.key === props.requestKey || current.has(row.key)),
            props.requestKey,
          );
    const open = next === null ? undefined : current.get(next.key);
    if (open === undefined) {
      void navigate({ to: INBOX_PATH, search: inboxTabSearch("needs"), replace: true });
    } else {
      dropSecondPress();
      void openEntry(open, "needs", { replace: true });
    }
  });
  const unlisted = present ? null : `${threadLoaded}:${spaceId}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the request resolves in the thread or elsewhere, outside the Inbox, or the route names one no longer listed; Needs you takes its place
  useEffect(() => {
    if (unlisted !== null) settle();
  }, [settle, unlisted]);

  const requestId = entry?.requestId ?? null;
  const kind = entry?.request ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- puts the request's pending card in front, opening the status pill on it, once its thread renders it
  useEffect(() => {
    if (kind === null) return;
    if (requestId !== null) openPillRequest(threadKey, requestId);
    return revealRequestCard(kind, requestId);
  }, [kind, requestId, threadKey]);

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

  return (
    <InboxDetailToolbar
      ref={barRef}
      data-inbox-request-bar
      role="region"
      aria-label={gt`Waiting on you`}
      tab="needs"
      onBack={backToList}
      steps={<InboxAskSteps itemKey={props.requestKey} />}
    >
      {entry === null ? null : <InboxRequestSummary entry={entry} labels={labels} />}
    </InboxDetailToolbar>
  );
}

function InboxRequestSummary(props: {
  readonly entry: InboxRequestEntry;
  readonly labels: Readonly<Record<InboxRequestKind, string>>;
}) {
  const { entry } = props;
  return (
    <span className="flex min-w-0 items-center gap-1.5 pe-2 text-sm">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
      <span className="shrink-0 font-medium">{props.labels[entry.request]}</span>
      {entry.title === null ? null : (
        <span className="min-w-0 truncate text-muted-foreground">{entry.title}</span>
      )}
      {entry.more === 0 ? null : <InboxRequestMore count={entry.more} />}
      {entry.at === null ? null : (
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          <Age at={entry.at} />
        </span>
      )}
    </span>
  );
}

/** "+1 more": the thread's other requests waiting behind the one shown. */
export function InboxRequestMore(props: { readonly count: number }) {
  const gt = useGT();
  return (
    <span data-inbox-request-more className="shrink-0 text-muted-foreground text-xs tabular-nums">
      {gt({
        context: "how many more of a thread's requests wait behind the one shown",
      })`+${{ count: props.count }} more`}
    </span>
  );
}
