import { boardItemKey, plainBoardText, type BoardItemRow } from "./board.logic";
import type { BoardData, BoardDesk, BoardWorkRow } from "./boardData";

import type { Milestone } from "./boardMilestones";

export interface BoardNode {
  goal?: Milestone;
  readonly key: string;
  readonly id: string;
  readonly desk: BoardDesk;
  item: BoardItemRow | null;
  readonly work: BoardWorkRow[];
  readonly before: Set<string>;
  readonly after: Set<string>;
}

export function workCell(row: BoardWorkRow, ...names: string[]) {
  const index = row.cols.findIndex((col) => names.includes(col.trim().toLowerCase()));
  return plainBoardText(row.cells[index] ?? "").trim();
}

export function nodeTitle(node: BoardNode) {
  if (node.goal) return node.goal.title;
  if (node.item) return plainBoardText(node.item.item.ask);
  const first = node.work[0];
  return (first && workCell(first, "what", "what for", "title")) || node.id;
}

export function boardGraph(data: BoardData | null, deskSlug: string | null) {
  const nodes = new Map<string, BoardNode>();
  for (const desk of data?.desks ?? []) {
    if (deskSlug !== null && desk.slug !== deskSlug) continue;
    const node = (id: string): BoardNode => {
      const key = boardItemKey(desk.slug, id);
      const existing = nodes.get(key);
      if (existing) return existing;
      const created: BoardNode = {
        key,
        id,
        desk,
        item: null,
        work: [],
        before: new Set(),
        after: new Set(),
      };
      nodes.set(key, created);
      return created;
    };
    const connect = (a: BoardNode, b: BoardNode) => {
      if (a === b) return;
      a.after.add(b.key);
      b.before.add(a.key);
    };
    for (const item of desk.items) {
      const entry = node(item.id);
      entry.item = { key: entry.key, desk, item };
      for (const id of item.unblocks) connect(entry, node(id));
    }
    for (const row of [...desk.rows, ...(desk.milestones ?? [])]) {
      // A ticket can have several work rows, sometimes with different states.
      const entry = node(row.id);
      entry.work.push(row);
      for (const id of row.blockedBy) connect(node(id), entry);
      for (const id of row.unblocks) connect(entry, node(id));
    }
  }
  return nodes;
}

export type BoardGraph = ReturnType<typeof boardGraph>;

// Breadth first keeps the nearest reference visible when paths converge or form a cycle.
export function boardPath(graph: BoardGraph, focus: BoardNode, limit: number) {
  const seen = new Set([focus.key]);
  function walk(direction: "before" | "after") {
    let level = [focus];
    const levels: BoardNode[][] = [];
    while (levels.length < limit) {
      const next: BoardNode[] = [];
      for (const current of level) {
        for (const key of current[direction]) {
          const candidate = graph.get(key);
          if (candidate && !seen.has(key)) {
            seen.add(key);
            next.push(candidate);
          }
        }
      }
      if (!next.length) break;
      levels.push(next);
      level = next;
    }
    return levels;
  }
  const upstream = walk("before").reverse();
  const downstream = walk("after");
  const path = [[focus], ...downstream];
  // Show the other gates on each step, even when they aren't downstream of the focus.
  for (const [index, column] of downstream.entries()) {
    const previous = path[index];
    if (!previous) continue;
    for (const step of column) {
      if (step.goal) continue;
      for (const key of step.before) {
        const gate = graph.get(key);
        if (gate && !seen.has(key)) {
          seen.add(key);
          previous.push(gate);
        }
      }
    }
  }
  return [...upstream, ...path];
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

export function mapKind(
  node: BoardNode,
): "goal" | "active" | "later" | "blocked" | "decision" | "waiting" | "reference" {
  if (node.goal) return "goal";
  if (node.work.some((row) => /milestone/i.test(row.section))) return "goal";
  const item = node.item?.item;
  if (item) {
    if (item.status === "working") return "active";
    if (item.when === "later") return "later";
    if (item.banner) return "blocked";
    return "decision";
  }
  if (!node.work.length) return "reference";
  const wait = node.work.find((row) => /waiting/i.test(row.section));
  if (wait) return waitingOwner(wait).group === "others" ? "waiting" : "decision";
  if (node.before.size || node.work.some((row) => /blocked|queued/i.test(row.section)))
    return "blocked";
  return "active";
}
