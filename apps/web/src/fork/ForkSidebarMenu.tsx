import type { ComponentProps } from "react";

import { SidebarMenu } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";

/**
 * The sidebar's rows that aren't threads (the Inbox's places and projects, the Board's pages) are
 * the app's own menu buttons, 32px tall, inset 8px, with an 18px icon (FORK_SIDEBAR_ICON) and 8px
 * after it. The Space's row above them has the same measures.
 */
export function ForkSidebarMenu({ className, ...props }: ComponentProps<typeof SidebarMenu>) {
  return (
    <SidebarMenu
      data-fork-sidebar-menu
      className={cn("[--sidebar-row-content-inset:--spacing(2)]", className)}
      {...props}
    />
  );
}

export const FORK_SIDEBAR_ICON = "size-4.5 shrink-0";

/** A row's words: the button's own resting color is too faint to read (3.2:1). */
export const FORK_SIDEBAR_TEXT =
  "in-[[data-active=false]:not(:hover)]:text-sidebar-muted-foreground";
