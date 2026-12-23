import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon, ArrowUpRightIcon } from "lucide-react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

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

/** The card an open ask's, closed ask's or job's text sits on. */
export const INBOX_CARD_CLASS =
  "flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs/5";

/** A toolbar button, with its key in its tooltip. */
export function InboxToolbarTooltip(props: {
  readonly label: string;
  readonly shortcut: InboxShortcutId;
  readonly render: ReactElement;
  readonly children: ReactNode;
}) {
  const { inboxShortcuts } = useForkSettings();
  const key = inboxShortcutLabel(inboxShortcuts, props.shortcut, navigator.platform);
  return (
    <SharedTooltipTrigger
      render={props.render}
      side="bottom"
      label={
        <span className="flex items-center gap-1.5">
          {props.label}
          {key === null ? null : <Kbd>{key}</Kbd>}
        </span>
      }
    >
      {props.children}
    </SharedTooltipTrigger>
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
  readonly children?: ReactNode;
} & Omit<ComponentProps<"div">, "className">) {
  const gt = useGT();
  const labels = useInboxTabLabels();
  const split = useInboxSplit();
  const overList = useRightPanelSheetLayout();
  const maximized = useInboxUiStore((state) => state.splitMaximized);
  const { inboxShortcuts } = useForkSettings();
  const backTo = {
    needs: gt`Back to Needs you`,
    running: gt`Back to Running`,
    projects: gt`Back to Projects`,
    closed: gt`Back to Recently closed`,
    snoozed: gt`Back to Snoozed`,
  }[tab];
  return (
    <div
      {...props}
      data-inbox-detail-toolbar
      className="chat-composer-lane shrink-0 border-border/60 border-b bg-background py-1"
    >
      <div className="chat-content-lane @container/detail-toolbar">
        {/* The first button's label, not its edge, lines up with the text below. */}
        <div className="-mx-2 flex min-h-7 min-w-0 items-center gap-1">
          {split && !overList && !maximized ? null : (
            <InboxToolbarTooltip
              label={backTo}
              shortcut="back"
              render={
                <Button
                  size="xs"
                  variant="ghost-muted"
                  aria-label={backTo}
                  aria-keyshortcuts={inboxAriaKeyShortcut(
                    inboxShortcuts,
                    "back",
                    navigator.platform,
                  )}
                  onClick={onBack}
                />
              }
            >
              <ArrowLeftIcon />
              {labels[tab]}
            </InboxToolbarTooltip>
          )}
          {steps}
          {children === undefined ? null : (
            <div className="ms-auto flex min-w-0 items-center gap-0.5">{children}</div>
          )}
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
  /** Null for a row its list doesn't hold. */
  readonly position: string | null;
  readonly previous: InboxToolbarStep;
  readonly next: InboxToolbarStep;
}) {
  const { inboxShortcuts } = useForkSettings();
  const steps = [
    { id: "previous", step: props.previous, icon: <ArrowUpIcon /> },
    { id: "next", step: props.next, icon: <ArrowDownIcon /> },
  ] as const;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {props.position === null ? null : (
        <span data-inbox-ask-position className="px-2 text-muted-foreground text-xs tabular-nums">
          {props.position}
        </span>
      )}
      {steps.map(({ id, step, icon }) => (
        <InboxToolbarTooltip
          key={id}
          label={step.label}
          shortcut={step.shortcut}
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={step.open === null}
              aria-label={step.label}
              aria-keyshortcuts={inboxAriaKeyShortcut(
                inboxShortcuts,
                step.shortcut,
                navigator.platform,
              )}
              onClick={() => step.open?.()}
            />
          }
        >
          {icon}
        </InboxToolbarTooltip>
      ))}
    </span>
  );
}

/** Opens the thread behind what is open; nothing without one. */
export function InboxOpenThreadButton(props: { readonly onOpen: (() => void) | null }) {
  const gt = useGT();
  if (props.onOpen === null) return null;
  return (
    <Button size="xs" variant="ghost-muted" onClick={props.onOpen}>
      <ArrowUpRightIcon />
      {gt`Open thread`}
    </Button>
  );
}

/** What the Inbox has open: its toolbar, then its content scrolling under it. */
export function InboxDetailView({
  toolbar,
  children,
  className,
  ...props
}: { readonly toolbar: ReactNode } & ComponentProps<"div">) {
  return (
    <div {...props} className={cn("flex min-h-0 flex-1 flex-col", className)}>
      {toolbar}
      <div className="chat-composer-lane min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
