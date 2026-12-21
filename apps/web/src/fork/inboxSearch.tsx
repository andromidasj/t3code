import type { AnyRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { createContext, use, type ReactNode } from "react";

import { Button } from "~/components/ui/button";

import type { InboxTab } from "./inbox.logic";
import { inboxSearchKey, setInboxSearch, useInboxUiStore } from "./inboxUiStore";
import {
  INBOX_PATH,
  INBOX_SEARCH_INPUT,
  inboxTabSearch,
  locationInboxTab,
  readActiveSpaceViewKey,
  readInboxSplit,
  useActiveSpaceViewKey,
} from "./inboxView";

/** The shown Space's search of a list: its query, or null while it is closed. */
export function useInboxSearch(tab: InboxTab): string | null {
  const key = inboxSearchKey(useActiveSpaceViewKey(), tab);
  return useInboxUiStore((state) => state.searches[key] ?? null);
}

// Set by a way in that opens the search; the field takes focus as it mounts, once.
let focusOnMount = false;

/**
 * Opens the shown tab's search at the top of its list and focuses it: from the list, from an
 * open ask (over a thread or alone) or a closed one, which go back to their list for it (the
 * Split layout's is beside them).
 */
export function openInboxSearch(router: Pick<AnyRouter, "state" | "navigate">): void {
  const { location } = router.state;
  const tab = locationInboxTab(location);
  const key = inboxSearchKey(readActiveSpaceViewKey(), tab);
  if (useInboxUiStore.getState().searches[key] === undefined) setInboxSearch(key, "");
  const input = document.querySelector<HTMLInputElement>(INBOX_SEARCH_INPUT);
  // The Split layout's list shows beside what is open, unless the panel covers it.
  const split = readInboxSplit();
  if (split) useInboxUiStore.setState({ splitMaximized: false });
  const onList =
    location.pathname === INBOX_PATH &&
    (split ||
      (location.search.inboxItem === undefined &&
        location.search.inboxClosed === undefined &&
        location.search.inboxRun === undefined));
  if (onList && input !== null) {
    input.focus();
    input.select();
    return;
  }
  focusOnMount = true;
  if (!onList) void router.navigate({ to: INBOX_PATH, search: inboxTabSearch(tab) });
}

const focusWhenAsked = (input: HTMLInputElement | null) => {
  if (input === null || !focusOnMount) return;
  focusOnMount = false;
  input.focus();
};

/** The list's search query, for its rows' highlights; empty while none. */
const SearchQueryContext = createContext("");

export function InboxSearchQuery(props: { query: string; children: ReactNode }) {
  return <SearchQueryContext value={props.query.trim()}>{props.children}</SearchQueryContext>;
}

/** Text with the list's search query marked wherever it appears, any case. */
export function SearchHighlight(props: { text: string }): ReactNode {
  const query = use(SearchQueryContext);
  if (query === "") return props.text;
  const lower = props.text.toLowerCase();
  const needle = query.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
    if (at > from) parts.push(props.text.slice(from, at));
    parts.push(
      <mark key={at} data-inbox-search-match className="inbox-search-mark">
        {props.text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  if (parts.length === 0) return props.text;
  if (from < props.text.length) parts.push(props.text.slice(from));
  return parts;
}

/**
 * The search field at the top of a list: filters as you type, says how many rows match, ↓ goes
 * to the first result and Enter opens it, Escape clears and closes it.
 */
export function InboxSearchBar(props: {
  readonly tab: InboxTab;
  readonly query: string;
  readonly results: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const key = inboxSearchKey(useActiveSpaceViewKey(), props.tab);
  const firstRow = (input: HTMLElement) =>
    input.closest("[data-inbox-list]")?.querySelector<HTMLElement>("[data-inbox-row]") ?? null;
  return (
    <div className="sticky top-0 z-10 bg-background px-2 pt-2">
      <div className="mx-auto flex w-full max-w-5xl items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 focus-within:border-ring">
        <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={focusWhenAsked}
          data-inbox-search-input
          type="search"
          value={props.query}
          aria-label={gt`Search the list`}
          placeholder={gt`Search asks, summaries, desks and threads`}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
          onChange={(event) => setInboxSearch(key, event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              props.onClose();
            } else if (
              event.key === "ArrowDown" &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey &&
              !event.shiftKey
            ) {
              event.preventDefault();
              event.stopPropagation();
              firstRow(event.currentTarget)?.focus();
            } else if (event.key === "Enter") {
              event.preventDefault();
              event.stopPropagation();
              firstRow(event.currentTarget)?.click();
            }
          }}
        />
        {props.query.trim() === "" ? null : (
          <span
            data-inbox-search-results
            className="shrink-0 text-muted-foreground text-xs tabular-nums"
          >
            {props.results === 1 ? gt`1 result` : gt`${{ count: props.results }} results`}
          </span>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Close search`}
          onClick={props.onClose}
        >
          <XIcon />
        </Button>
      </div>
    </div>
  );
}
