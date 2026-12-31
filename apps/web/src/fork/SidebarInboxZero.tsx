import { T } from "gt-react";
import { InboxIcon } from "lucide-react";

/** Fills the list's place when every thread sits in a shelf, which stay at the bottom. */
export function SidebarInboxZero() {
  return (
    <div
      data-testid="sidebar-inbox-zero"
      className="flex flex-1 flex-col items-center justify-center gap-1 px-4 py-10 text-center"
    >
      <InboxIcon
        aria-hidden
        className="mb-2 size-7 text-sidebar-muted-foreground/60"
        strokeWidth={1.25}
      />
      <p className="text-sm font-medium text-sidebar-foreground/80">
        <T>Inbox zero</T>
      </p>
      <p className="text-xs text-sidebar-muted-foreground">
        <T>No threads need you.</T>
      </p>
    </div>
  );
}
