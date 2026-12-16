import { plainBoardText } from "./board.logic";
import type { BoardWorkRow } from "./boardData";

export function workCell(row: BoardWorkRow, ...names: string[]) {
  const index = row.cols.findIndex((col) => names.includes(col.trim().toLowerCase()));
  return plainBoardText(row.cells[index] ?? "").trim();
}

export function waitingOwner(row: BoardWorkRow) {
  const names = workCell(row, "who")
    .split(/\s*(?:,|&|\+|\/|\band\b)\s*/i)
    .filter(Boolean);
  const others = names.filter((name) => !/^(?:you|josh(?: andromidas)?|me)$/i.test(name));
  return {
    group: others.length === names.length ? "others" : others.length ? "shared" : "you",
    others: others.join(", "),
  } as const;
}
