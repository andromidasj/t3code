import { useGT } from "gt-react";
import { KeyboardIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Kbd, KbdGroup } from "~/components/ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { homeShortcutLabel } from "./boardShortcut";
import { formatShortcutLabel } from "~/keybindings";

/** Marks a Board list row's button (boardRows.tsx); the value is the row's item or thread key. */
const BOARD_ROW_ATTRIBUTE = "data-board-row";

function boardRows(list: ParentNode): HTMLElement[] {
  return [...list.querySelectorAll<HTMLElement>(`[${BOARD_ROW_ATTRIBUTE}]`)];
}

export function findBoardRow(list: ParentNode, key: string): HTMLElement | null {
  return boardRows(list).find((row) => row.getAttribute(BOARD_ROW_ATTRIBUTE) === key) ?? null;
}

/** ⌘Enter on a row is a ⌘-click on it. False when focus is not on a row. */
export function clickBoardRowFull(event: Pick<KeyboardEvent, "target" | "metaKey" | "ctrlKey">) {
  const row = event.target;
  if (!(row instanceof HTMLElement) || !row.hasAttribute(BOARD_ROW_ATTRIBUTE)) return false;
  const { metaKey, ctrlKey } = event;
  row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey, ctrlKey }));
  return true;
}

/**
 * Moves focus to the next or previous row the list shows. From outside the list it starts at the
 * selected row, else at the first (down) or last (up) row. Stops at either end.
 */
export function moveBoardRowFocus(list: ParentNode, step: 1 | -1): void {
  const rows = boardRows(list);
  const index = rows.findIndex((row) => row === document.activeElement);
  const target =
    index >= 0
      ? rows[index + step]
      : (rows.find((row) => row.getAttribute("aria-current") === "true") ??
        (step === 1 ? rows[0] : rows.at(-1)));
  target?.focus();
}

/** ⌘Enter on a Mac, Ctrl+Enter elsewhere: opens a row full screen, like ⌘-click. */
function boardOpenFullLabel(): string {
  return formatShortcutLabel({
    key: "enter",
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    modKey: true,
  });
}

/** The Board's keys, on hover or focus of a keyboard icon in its header. */
export function BoardKeysHelp() {
  const gt = useGT();
  const rows: ReadonlyArray<readonly [ReadonlyArray<string>, string]> = [
    [[homeShortcutLabel()], gt`Home`],
    [["J", "↓"], gt`Next row, or next item while one is open`],
    [["K", "↑"], gt`Previous row, or previous item while one is open`],
    [["Enter"], gt`Open the row`],
    [[boardOpenFullLabel()], gt`Open the thread, or an item's bot thread, full screen`],
    [["Esc"], gt`Close the item`],
  ];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Keyboard shortcuts for the Board`}
          />
        }
      >
        <KeyboardIcon />
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 py-0.5">
          {rows.map(([keys, label]) => (
            <div key={label} className="contents">
              <KbdGroup>
                {keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </KbdGroup>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
