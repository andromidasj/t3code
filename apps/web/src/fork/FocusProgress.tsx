import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, ListIcon, type LucideIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { cn } from "~/lib/utils";

import { plainBoardText } from "./board.logic";
import { boardItemTypeLabel } from "./boardRows";
import type { FocusRow } from "./focus.logic";
import { useFocusStore } from "./focusView";
import { inboxTabCount } from "./inbox.logic";
import { askGlyph, REQUEST_GLYPHS } from "./InboxPage";
import { useInboxRequestLabels } from "./InboxRequestBar";
import { Age, inboxThreadTitle } from "./InboxSidebar";
import type { FocusModel } from "./useFocus";

/** A decision by name: the ask itself, or what a thread's request needs. */
export function useFocusRowName() {
  const gt = useGT();
  const labels = useInboxRequestLabels();
  return (row: FocusRow): string =>
    row.kind === "item"
      ? plainBoardText(row.row.item.ask)
      : `${labels[row.request]}: ${row.title ?? inboxThreadTitle(row.thread.title, gt)}`;
}

/** Past this many the marks are one line that fills. */
const MARKS = 12;

/**
 * The open decision's place among the ones still to do, which opens them all by name, then how far
 * the sitting is: a mark for each it took, and how many are done.
 */
export function FocusProgressLine(props: {
  readonly focus: FocusModel;
  /** The sitting as it can be gone through now. */
  readonly queue: FocusModel["queue"];
  readonly current: string | null;
  readonly onOpen: (key: string) => void;
  readonly onList: () => void;
}) {
  const gt = useGT();
  const rewarded = useFocusStore((state) => state.reward?.key ?? null);
  const { queue, current } = props;
  const rows = props.focus.today;
  const place = rows.findIndex((row) => row.key === current) + 1;
  const total = queue.order.length;
  const done = queue.done.length;
  const count =
    place === 0
      ? gt`${{ count: rows.length }} for today`
      : gt({ context: "a decision's place among today's" })`${{ place }} of ${{
          total: rows.length,
        }}`;
  return (
    <div className="flex min-w-0 items-center gap-2 text-muted-foreground text-xs [-webkit-app-region:no-drag]">
      <Menu>
        <MenuTrigger
          render={<Button size="xs" variant="ghost-muted" />}
          aria-label={gt({
            context: "opens a menu of today's decisions",
          })`${{ count }}, show them all`}
        >
          <span data-focus-progress className="whitespace-nowrap tabular-nums">
            {count}
          </span>
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="start" className="w-96">
          {rows.map((row) => (
            <FocusMenuRow
              key={row.key}
              row={row}
              glyph={
                row.kind === "item" ? askGlyph(row.row.item.type) : REQUEST_GLYPHS[row.request]
              }
              current={row.key === current}
              onOpen={() => props.onOpen(row.key)}
            />
          ))}
          <MenuSeparator />
          {done === 0 ? null : (
            <p data-focus-menu-done className="px-2 py-1 text-muted-foreground text-xs">
              {gt`${{ count: done }} done this session`}
            </p>
          )}
          <MenuItem onClick={props.onList}>
            <ListIcon />
            {gt({
              context: "opens the whole list of asks in place of one at a time",
            })`View all ${{ count: inboxTabCount(props.focus.all, "needs") }} as list`}
          </MenuItem>
        </MenuPopup>
      </Menu>
      {total < 2 ? null : total <= MARKS ? (
        <span
          aria-hidden
          data-focus-marks
          className="flex min-w-0 items-center gap-1 @max-2xl/inbox:hidden"
        >
          {queue.order.map((key) => (
            <span
              key={key}
              data-mark={queue.done.includes(key) ? "done" : key === current ? "open" : "todo"}
              className={cn(
                "h-1 w-4 min-w-1 rounded-full",
                queue.done.includes(key)
                  ? "bg-success/70"
                  : key === current
                    ? "bg-primary"
                    : "bg-muted-foreground/20",
                key === rewarded && "focus-mark-pop",
              )}
            />
          ))}
        </span>
      ) : (
        <span
          aria-hidden
          data-focus-marks
          className={cn(
            "h-1 w-32 min-w-8 overflow-hidden rounded-full bg-muted-foreground/20 @max-2xl/inbox:hidden",
            rewarded !== null && "focus-mark-pop",
          )}
        >
          <span
            className="block h-full rounded-full bg-success/70 motion-safe:transition-[width] motion-safe:duration-300"
            style={{ width: `${(done / total) * 100}%` }}
          />
        </span>
      )}
      {done === 0 ? null : (
        <span
          data-focus-done
          className="shrink-0 whitespace-nowrap tabular-nums opacity-80 @max-sm/inbox:hidden"
        >
          {gt({ context: "how many of today's decisions are done" })`${{ count: done }} done`}
        </span>
      )}
    </div>
  );
}

function FocusMenuRow(props: {
  readonly row: FocusRow;
  readonly glyph: LucideIcon;
  readonly current: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const nameOf = useFocusRowName();
  const { row, current, glyph: Glyph } = props;
  const kind = row.kind === "item" ? row.row.item.type : row.request;
  return (
    <MenuItem
      data-focus-menu-row={row.key}
      disabled={current}
      aria-current={current || undefined}
      onClick={props.onOpen}
    >
      <Glyph
        data-ask-kind={kind}
        {...(row.kind === "item"
          ? { role: "img", "aria-label": boardItemTypeLabel(row.row.item.type, gt) }
          : { "aria-hidden": true })}
      />
      <span className="min-w-0 flex-1 truncate">{nameOf(row)}</span>
      {row.at === null ? null : (
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          <Age at={row.at} />
        </span>
      )}
      <span className="flex w-4 shrink-0 justify-end">
        {current ? <CheckIcon data-focus-menu-check aria-hidden className="size-4" /> : null}
      </span>
    </MenuItem>
  );
}
