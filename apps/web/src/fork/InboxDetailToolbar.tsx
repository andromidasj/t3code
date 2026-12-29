import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon, ArrowUpRightIcon } from "lucide-react";
import type { ComponentProps, ReactNode, RefObject } from "react";

import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useRightPanelSheetLayout } from "~/hooks/useRightPanelSheetLayout";
import { cn } from "~/lib/utils";

import { useForkSettings } from "./forkSettings";
import type { InboxTab } from "./inbox.logic";
import { useInboxTabLabels } from "./InboxSidebar";
import {
  inboxAriaKeyShortcut,
  inboxShortcutLabel,
  type InboxShortcutId,
} from "./inboxShortcuts.logic";
import { useInboxSplit } from "./inboxView";
import { useInboxUiStore } from "./inboxUiStore";
import { useOpenThread } from "./useInbox";

/** The card an open ask's, closed ask's or job's text sits on. */
export const INBOX_CARD_CLASS =
  "flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs/5";

/** A toolbar button, named by `label` and with its key in its tooltip. */
export function InboxToolbarButton({
  label,
  shortcut,
  ...props
}: {
  readonly label: string;
  readonly shortcut: InboxShortcutId;
} & Omit<ComponentProps<typeof Button>, "variant" | "aria-label" | "aria-keyshortcuts">) {
  const { inboxShortcuts } = useForkSettings();
  const { platform } = navigator;
  const key = inboxShortcutLabel(inboxShortcuts, shortcut, platform);
  return (
    <SharedTooltipTrigger
      render={
        <Button
          {...props}
          variant="ghost-muted"
          aria-label={label}
          aria-keyshortcuts={inboxAriaKeyShortcut(inboxShortcuts, shortcut, platform)}
        />
      }
      side="bottom"
      label={
        <span className="flex items-center gap-1.5">
          {label}
          {key === null ? null : <Kbd>{key}</Kbd>}
        </span>
      }
    />
  );
}

/**
 * The bar over whatever the Inbox opens, always in this order: the way back to its tab, its place
 * in the list with ↑ and ↓ (`steps`), then what it can do (`children`). Beside its list, in the
 * Split layout, it needs no way back.
 */
export function InboxDetailToolbar({
  tab,
  onBack,
  steps,
  children,
  ...props
}: {
  readonly tab: InboxTab;
  readonly onBack: () => void;
  readonly steps: ReactNode;
  readonly children: ReactNode;
} & Omit<ComponentProps<"div">, "className">) {
  const gt = useGT();
  const labels = useInboxTabLabels();
  const split = useInboxSplit();
  const overList = useRightPanelSheetLayout();
  const maximized = useInboxUiStore((state) => state.splitMaximized);
  const alone = !split || overList || maximized;
  const backTo = {
    workstreams: gt`Back to Workstreams`,
    needs: gt`Back to Needs you`,
    running: gt`Back to Running`,
    projects: gt`Back to Projects`,
    closed: gt`Back to Recently closed`,
    snoozed: gt`Back to Snoozed`,
  }[tab];
  return (
    <InboxDetailBar
      {...props}
      back={alone ? { label: backTo, place: labels[tab], onBack } : null}
      steps={steps}
    >
      {children}
    </InboxDetailBar>
  );
}

/** InboxDetailToolbar's bar, for any place an Inbox list opens something in. */
export function InboxDetailBar({
  back,
  steps,
  wide = false,
  children,
  ...props
}: {
  /** The way back to its list (`place`); null beside it. */
  readonly back: {
    readonly label: string;
    readonly place: string;
    readonly onBack: () => void;
  } | null;
  readonly steps: ReactNode;
  /** Runs the page's width, over content that does. */
  readonly wide?: boolean;
  readonly children: ReactNode;
} & Omit<ComponentProps<"div">, "className">) {
  return (
    <div
      {...props}
      data-inbox-detail-toolbar
      className={cn(
        "shrink-0 border-border/60 border-b bg-background py-1",
        wide ? "px-4" : "chat-composer-lane",
      )}
    >
      <div className={cn("@container/detail-toolbar", !wide && "chat-content-lane")}>
        {/* The first button's label, not its edge, lines up with the text below. */}
        <div className="-mx-2 flex min-h-7 min-w-0 items-center gap-1">
          {back === null ? null : (
            <InboxToolbarButton label={back.label} shortcut="back" size="xs" onClick={back.onBack}>
              <ArrowLeftIcon />
              {/* Its tooltip and the page's title still say where, where the actions need the room. */}
              <span className="@max-md/detail-toolbar:sr-only">{back.place}</span>
            </InboxToolbarButton>
          )}
          {steps}
          <div className="ms-auto flex min-w-0 items-center gap-0.5">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** One of the toolbar's arrows; `open` is null where it leads nowhere. */
export interface InboxToolbarStep {
  readonly label: string;
  readonly shortcut: InboxShortcutId;
  readonly open: (() => void) | null;
}

/** "2 of 5", where the open row sits in its list, then ↑ and ↓. */
export function InboxToolbarSteps(props: {
  /** From 1; 0 for a row its list doesn't hold. */
  readonly position: number;
  readonly count: number;
  readonly previous: InboxToolbarStep;
  readonly next: InboxToolbarStep;
}) {
  const gt = useGT();
  const { position, count } = props;
  const steps = [
    { id: "previous", step: props.previous, icon: <ArrowUpIcon /> },
    { id: "next", step: props.next, icon: <ArrowDownIcon /> },
  ] as const;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {position === 0 ? null : (
        <span data-inbox-ask-position className="px-2 text-muted-foreground text-xs tabular-nums">
          {gt({ context: "an open ask's place in its list" })`${{ position }} of ${{ count }}`}
        </span>
      )}
      {steps.map(({ id, step, icon }) => (
        <InboxToolbarButton
          key={id}
          label={step.label}
          shortcut={step.shortcut}
          size="icon-xs"
          disabled={step.open === null}
          onClick={() => step.open?.()}
        >
          {icon}
        </InboxToolbarButton>
      ))}
    </span>
  );
}

/** Opens the thread behind what is open; nothing without one. */
export function InboxOpenThreadButton(props: {
  readonly thread: { readonly environmentId: string; readonly threadId: string } | null;
}) {
  const gt = useGT();
  const openThread = useOpenThread();
  const { thread } = props;
  if (thread === null) return null;
  return (
    <Button size="xs" variant="ghost-muted" onClick={() => void openThread(thread)}>
      <ArrowUpRightIcon />
      {gt`Open thread`}
    </Button>
  );
}

/** What the Inbox has open: its toolbar, then its content scrolling under it. */
export function InboxDetailView({
  toolbar,
  children,
  ref,
}: {
  readonly toolbar: ReactNode;
  readonly children: ReactNode;
  readonly ref: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      {toolbar}
      <div className="chat-composer-lane min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

/** A panel's one line and its way back, while it has nothing to show. */
export function InboxPanelNotice({
  ref,
  text,
  children,
}: {
  ref: RefObject<HTMLDivElement | null>;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="chat-composer-lane min-h-0 flex-1 overflow-y-auto outline-none"
    >
      <div className="chat-content-lane flex flex-col items-start gap-2 py-4">
        <p className="text-muted-foreground text-sm">{text}</p>
        {children === undefined ? null : (
          <div className="flex flex-wrap items-center gap-1">{children}</div>
        )}
      </div>
    </div>
  );
}
