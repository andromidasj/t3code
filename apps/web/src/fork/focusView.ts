import * as Schema from "effect/Schema";
import { create } from "zustand";

import { readLocalStorageValue, useLocalStorage } from "~/hooks/useLocalStorage";

import { EMPTY_FOCUS_QUEUE, type FocusQueue } from "./focus.logic";
import type { InboxTab } from "./inbox.logic";
import { readActiveSpaceViewKey, readInboxMode, useInboxMode, useRouteInboxTab } from "./inboxView";

const NEEDS_VIEW_KEY = "t3code:fork:r1:needs-view";
const NeedsViewSchema = Schema.Literals(["focus", "list"]);
/** How Needs you opens on this device: one decision at a time, or its whole list. */
export type NeedsView = typeof NeedsViewSchema.Type;

export const useNeedsView = () =>
  useLocalStorage<NeedsView, NeedsView>(NEEDS_VIEW_KEY, "focus", NeedsViewSchema);

/** Needs you is set to open as Focus, whichever of the two shows now. */
export const useFocusMode = (): boolean => {
  const inboxMode = useInboxMode();
  const [view] = useNeedsView();
  return inboxMode && view === "focus";
};

const readFocusMode = (): boolean =>
  !useFocusStore.getState().asList &&
  readInboxMode() &&
  readLocalStorageValue(NEEDS_VIEW_KEY, "focus", NeedsViewSchema) === "focus";

/** Whether `tab` opens as Focus, read now. */
export const readFocusTab = (tab: InboxTab): boolean => tab === "needs" && readFocusMode();

/** Whether the route's tab is Focus. */
export const useFocusTab = (): boolean => {
  const mode = useFocusMode();
  const asList = useFocusStore((state) => state.asList);
  return useRouteInboxTab() === "needs" && mode && !asList;
};

/** Where an answer was pressed, in the window, and its words. */
interface FocusPress {
  readonly label: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

interface FocusState {
  /** Each Space's sitting. */
  readonly queues: Readonly<Record<string, FocusQueue>>;
  /** The ask whose reply is being written, where its answers were. */
  readonly replyKey: string | null;
  /** The row whose folded part is open. */
  readonly unfoldedKey: string | null;
  /** The answer that last went out, for the line that says so in its Space. */
  readonly sent: { readonly key: string; readonly space: string | null } | null;
  /** Why each request's last answer failed, kept while other decisions show. */
  readonly failed: Readonly<Record<string, string>>;
  /** When each request answered here went out, for the moment before its thread says so. */
  readonly acted: Readonly<Record<string, number>>;
  /** Today opened without a Board that is slow to answer, whose asks join the end. */
  readonly started: boolean;
  /** Focus's list was asked for, until Focus is opened again or the app reloads. */
  readonly asList: boolean;
  /** The decision just answered, for the moment its reward plays. */
  readonly reward: {
    readonly id: number;
    readonly key: string;
    readonly press: FocusPress | null;
  } | null;
}

export const useFocusStore = create<FocusState>(() => ({
  queues: {},
  replyKey: null,
  unfoldedKey: null,
  sent: null,
  failed: {},
  acted: {},
  started: false,
  asList: false,
  reward: null,
}));

/** Covers the longest of the reward's animations (board.css). */
const REWARD_MS = 900;
let rewards = 0;
let pressed: FocusPress | null = null;

/** Remembers an answer's button as it is pressed: it is gone by the time the answer counts. */
export function noteFocusPress(button: HTMLElement, label: string): void {
  const { left, top, width, height } = button.getBoundingClientRect();
  const press = { label, left, top, width, height };
  pressed = press;
  setTimeout(() => {
    if (pressed === press) pressed = null;
  }, 1_000);
}

/** Plays the reward for an answered decision, over the last one's if that still shows. */
export function rewardFocusAnswer(key: string): void {
  const reward = { id: ++rewards, key, press: pressed };
  pressed = null;
  useFocusStore.setState({ reward });
  setTimeout(
    () => useFocusStore.setState((state) => (state.reward === reward ? { reward: null } : state)),
    REWARD_MS,
  );
}

/** How long the line for an answer that went out stays. */
const SENT_LINE_MS = 8_000;

export function noteFocusSent(key: string, space = readActiveSpaceViewKey()): void {
  const sent = { key, space };
  useFocusStore.setState({ sent });
  setTimeout(
    () => useFocusStore.setState((state) => (state.sent === sent ? { sent: null } : state)),
    SENT_LINE_MS,
  );
}

export const readFocusQueue = (space: string): FocusQueue =>
  useFocusStore.getState().queues[space] ?? EMPTY_FOCUS_QUEUE;

export const writeFocusQueue = (space: string, queue: FocusQueue): void =>
  useFocusStore.setState((state) =>
    state.queues[space] === queue ? state : { queues: { ...state.queues, [space]: queue } },
  );

/** What the page showing Focus does for the parts of the Inbox that finish an ask or leave it. */
interface FocusPageActions {
  /** Opens what follows `key`, answered or moved, unless the user already went elsewhere. */
  readonly advance: (key: string) => void;
  /** One step back out: the reply or conversation, else the list a row was opened from. */
  readonly back: () => void;
  readonly step: (step: 1 | -1) => void;
  /** Takes back the answer just given, and opens its ask again. */
  readonly undo: () => void;
  /** Opens the row at a place, from 1. */
  readonly jump: (place: number) => void;
}

let shownPage: FocusPageActions | null = null;

export function registerFocusPage(actions: FocusPageActions): () => void {
  shownPage = actions;
  return () => {
    if (shownPage === actions) shownPage = null;
  };
}

/** The page's actions while Focus shows, else null. */
export const focusPageActions = (): FocusPageActions | null => shownPage;
