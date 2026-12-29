import type { AnyRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { SearchIcon, XIcon } from "lucide-react";
import { createContext, use, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";

import { readFocusTab } from "./focusView";
import { useForkSettings } from "./forkSettings";
import { inboxAriaKeyShortcut } from "./inboxShortcuts.logic";
import { inboxSearchKey, setInboxSearch, useInboxUiStore, type InboxListId } from "./inboxUiStore";
import {
  INBOX_PATH,
  INBOX_SEARCH_INPUT,
  inboxTabSearch,
  locationInboxTab,
  readInboxSplit,
  useActiveSpaceViewKey,
} from "./inboxView";

/** The shown Space's search of a list: its query, or null while it has none. */
export function useInboxSearch(tab: InboxListId): string | null {
  const key = inboxSearchKey(useActiveSpaceViewKey(), tab);
  return useInboxUiStore((state) => state.searches[key] ?? null);
}

// Set by a way in from another page; the field takes focus as it mounts, once.
let focusOnMount = false;

/**
 * Focuses the shown tab's search at the top of its list: from the list, from an open ask (over a
 * thread or alone) or a closed one, which go back to their list for it (the Split layout's is
 * beside them). Inbox zero has no search, and stays as it is.
 */
export function openInboxSearch(router: Pick<AnyRouter, "state" | "navigate">): void {
  const { location } = router.state;
  const tab = locationInboxTab(location);
  const input = document.querySelector<HTMLInputElement>(INBOX_SEARCH_INPUT);
  if (readFocusTab(tab)) {
    if (input === null) {
      focusOnMount = true;
      void router.navigate({ to: INBOX_PATH, search: { inboxWait: true } });
    } else {
      input.focus();
      input.select();
    }
    return;
  }
  // The Split layout's list shows beside what is open, unless the panel covers it.
  const split = readInboxSplit();
  if (split) useInboxUiStore.setState({ splitMaximized: false });
  const onList =
    location.pathname === INBOX_PATH &&
    (split ||
      (location.search.inboxItem === undefined &&
        location.search.inboxClosed === undefined &&
        location.search.inboxRun === undefined &&
        location.search.inboxProject === undefined));
  if (onList && input !== null) {
    input.focus();
    input.select();
    return;
  }
  if (onList) return;
  focusOnMount = true;
  void router.navigate({ to: INBOX_PATH, search: inboxTabSearch(tab) });
}

/** Focuses a list's search field in place, or as the list the caller opens next mounts it. */
export function focusInboxSearch(): void {
  const input = document.querySelector<HTMLInputElement>(INBOX_SEARCH_INPUT);
  focusOnMount = input === null;
  input?.focus();
  input?.select();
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

/** The query the list's rows are searched by; empty while none. */
export const useInboxRowsQuery = (): string => use(SearchQueryContext);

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
 * The search field in a list's toolbar, as the pull requests page's: filters as you type, says how
 * many rows match, ↓ goes to the first result and Enter opens it, Escape clears it, then goes back
 * to the list.
 */
export function InboxSearchField(props: {
  readonly tab: InboxListId;
  readonly query: string;
  readonly results: number;
  readonly onLeave: () => void;
}) {
  const gt = useGT();
  const { inboxShortcuts } = useForkSettings();
  const key = inboxSearchKey(useActiveSpaceViewKey(), props.tab);
  const setQuery = (query: string) => setInboxSearch(key, query === "" ? null : query);
  const firstRow = (input: HTMLElement) =>
    input.closest("[data-inbox-list]")?.querySelector<HTMLElement>("[data-inbox-row]") ?? null;
  return (
    <InputGroup className="min-w-0 flex-1 **:[input]:h-9 sm:**:[input]:h-8">
      <InputGroupAddon>
        <SearchIcon aria-hidden />
      </InputGroupAddon>
      {/* Native search inputs clear on Escape even during IME composition. */}
      <InputGroupInput
        ref={focusWhenAsked}
        data-inbox-search-input
        type="text"
        role="searchbox"
        value={props.query}
        aria-label={gt`Search the list`}
        aria-keyshortcuts={inboxAriaKeyShortcut(inboxShortcuts, "searchList", navigator.platform)}
        placeholder={
          props.tab === "projects"
            ? gt`Search projects`
            : props.tab === "artifacts"
              ? gt`Search artifacts`
              : gt`Search asks, summaries, desks and threads`
        }
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (props.query === "") props.onLeave();
            else setQuery("");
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
      {props.query === "" ? null : (
        <InputGroupAddon align="inline-end">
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
            aria-label={gt`Clear search`}
            onClick={(event) => {
              setQuery("");
              event.currentTarget
                .closest('[data-slot="input-group"]')
                ?.querySelector<HTMLElement>(INBOX_SEARCH_INPUT)
                ?.focus();
            }}
          >
            <XIcon />
          </Button>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
