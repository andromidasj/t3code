import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ListFilterIcon,
  PlugIcon,
  SearchIcon,
  TriangleAlertIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import type { FocusEvent, KeyboardEvent, ReactNode, RefObject, UIEvent } from "react";

import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";

import { useForkSettings } from "./forkSettings";
import { onInboxListKeyDown } from "./inboxKeys";
import type { InboxListId } from "./inboxUiStore";
import {
  INBOX_SEARCH_INPUT,
  inboxScrollPlace,
  rememberInboxRowFocus,
  rememberInboxScroll,
} from "./inboxView";

/** What a list's scrolling element takes: its name, its keys, and where it was left. */
export function useInboxListProps(props: {
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly tab: InboxListId;
  readonly label: string;
  /** Its search query, or null. */
  readonly search: string | null;
  readonly clearSearch: () => void;
}) {
  const { inboxShortcuts } = useForkSettings();
  const router = useRouter();
  const { tab } = props;
  return {
    ref: props.ref,
    "data-inbox-list": true,
    "data-inbox-tab": tab,
    role: "region",
    "aria-label": props.label,
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      // Not from a row's menu or the Filter menu, whose keys React bubbles here from their portals.
      const inside = event.target instanceof Node && event.currentTarget.contains(event.target);
      if (inside && props.search !== null && !event.nativeEvent.isComposing) {
        const row = event.target instanceof HTMLElement ? event.target : null;
        const bare = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
        if (event.key === "Escape" && bare) {
          event.preventDefault();
          props.clearSearch();
          return;
        }
        // Up from the first result goes back to the search field.
        if (
          event.key === "ArrowUp" &&
          bare &&
          row?.dataset.inboxRow !== undefined &&
          event.currentTarget.querySelector("[data-inbox-row]") === row
        ) {
          event.preventDefault();
          event.currentTarget.querySelector<HTMLElement>(INBOX_SEARCH_INPUT)?.focus();
          return;
        }
      }
      onInboxListKeyDown(event, inboxShortcuts, { router });
    },
    onFocus: (event: FocusEvent<HTMLDivElement>) => {
      if (event.target instanceof HTMLElement && event.target.dataset.inboxRow !== undefined) {
        rememberInboxRowFocus(event.currentTarget, event.target);
      }
    },
    onScroll: (event: UIEvent<HTMLDivElement>) =>
      rememberInboxScroll(inboxScrollPlace({ tab }), event.currentTarget.scrollTop),
  };
}

/** A list under its search field, toolbar, filter pills and notice. */
export function InboxListBody(props: {
  readonly listProps: ReturnType<typeof useInboxListProps>;
  /** Its InboxSearchField. */
  readonly field: ReactNode;
  readonly toolbar: ReactNode;
  readonly pills: ReactNode;
  readonly notice: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div
      {...props.listProps}
      // Rows keep the list's place as they are drawn (useInboxRowDrawn), which the browser's
      // anchoring would do again. The scroll padding keeps a row the keys reach clear of the fade.
      className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 scroll-pt-(--workspace-titlebar-scroll-fade-height) scroll-pb-2 overflow-y-auto [overflow-anchor:none]"
    >
      <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-0 basis-full @lg/inbox:flex-1 @lg/inbox:basis-0">
              {props.field}
            </div>
            {props.toolbar}
          </div>
          {props.pills}
          {props.notice}
        </div>
        {props.children}
      </WorkspacePageContainer>
    </div>
  );
}

/** Over a list while a read fails: what may be missing, why, and a way to try again. */
export function InboxReadFailed(props: {
  readonly message: string;
  readonly error: string;
  readonly refreshing: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <Alert variant="warning" size="compact" data-inbox-board-failed>
      <TriangleAlertIcon />
      <AlertDescription>
        <Tooltip>
          <TooltipTrigger render={<span />}>{props.message}</TooltipTrigger>
          <TooltipPopup side="bottom" className="max-w-80 whitespace-pre-wrap break-all">
            {props.error}
          </TooltipPopup>
        </Tooltip>
      </AlertDescription>
      <AlertAction>
        <Button size="xs" variant="outline" onClick={props.onRetry}>
          <RefreshIcon refreshing={props.refreshing} />
          {gt`Retry`}
        </Button>
      </AlertAction>
    </Alert>
  );
}

/** A list with no rows: what that means, and the one thing to do about it. */
export function InboxEmpty(props: {
  /** The list's search, or empty while none. */
  readonly query: string;
  readonly searchHint: string;
  readonly filtered: boolean;
  readonly refreshing: boolean;
  /** Opens where a Board is connected; null once one is. */
  readonly onConnect: (() => void) | null;
  readonly onRefresh: () => void;
  readonly onClearFilter: () => void;
  readonly onClearSearch: () => void;
  /** What an empty list means with no search or filter on, and its button's label. */
  readonly otherwise: {
    readonly icon: LucideIcon;
    readonly title: string;
    readonly detail: string;
    readonly refresh: string;
  };
}) {
  const gt = useGT();
  const { onConnect, otherwise } = props;
  const shown: {
    readonly icon: LucideIcon;
    readonly title: string;
    readonly detail: string;
    readonly action: ReactNode;
  } =
    props.query !== ""
      ? {
          icon: SearchIcon,
          title: gt`Nothing matches your search`,
          detail: props.searchHint,
          action: (
            <Button size="sm" variant="outline" onClick={props.onClearSearch}>
              <XIcon />
              {gt`Clear search`}
            </Button>
          ),
        }
      : props.filtered
        ? {
            icon: ListFilterIcon,
            title: gt`Nothing here matches this filter`,
            detail: gt`Clear it to see the whole list.`,
            action: (
              <Button size="sm" variant="outline" onClick={props.onClearFilter}>
                <XIcon />
                {gt`Clear filter`}
              </Button>
            ),
          }
        : onConnect !== null
          ? {
              icon: PlugIcon,
              title: gt`No board is connected`,
              detail: gt`Connect one to see what your bots need, run and plan.`,
              action: (
                <Button size="sm" onClick={onConnect}>
                  <PlugIcon />
                  {gt`Connect board`}
                </Button>
              ),
            }
          : {
              ...otherwise,
              // Not disabled as it reads, which would drop the keyboard's focus; a read under way
              // takes no other.
              action: (
                <Button size="sm" variant="outline" onClick={props.onRefresh}>
                  <RefreshIcon size="sm" refreshing={props.refreshing} />
                  {otherwise.refresh}
                </Button>
              ),
            };
  return (
    <Empty size="compact">
      <EmptyMedia variant="icon">
        <shown.icon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{shown.title}</EmptyTitle>
        <EmptyDescription>{shown.detail}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>{shown.action}</EmptyContent>
    </Empty>
  );
}
