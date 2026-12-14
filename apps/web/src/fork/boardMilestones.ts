import { relatedWork, type MatchIndex } from "./milestoneMatching";
import * as Schema from "effect/Schema";
import {
  boardItemKey,
  boardItemMatchesTags,
  isBoardTagFilterActive,
  type BoardTagFilter,
} from "./board.logic";
import type { BoardData } from "./boardData";
import { boardGraph, nodeTitle, workCell, type BoardGraph, type BoardNode } from "./boardMap";

export const LocalMilestones = Schema.Array(
  Schema.Struct({
    desk: Schema.String,
    id: Schema.String,
    title: Schema.String,
    due: Schema.String,
    requires: Schema.Array(Schema.String),
    domain: Schema.optionalKey(Schema.String),
    scope: Schema.optionalKey(Schema.String),
    auto: Schema.optionalKey(Schema.Boolean),
    excluded: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
);
export type LocalMilestone = (typeof LocalMilestones.Type)[number];

export interface Milestone {
  source: "board" | "linked" | "device";
  title: string;
  due: string;
  local?: LocalMilestone;
  domain: string;
  scope: string;
  excluded: readonly string[];
  support: Map<string, { source: "bot" | "match"; reason: string; excerpt?: string }>;
}

const scopes = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
)(import.meta.env.VITE_BOARD_GOAL_SCOPES ?? "{}");

function ids(value: string) {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function projectGraph(
  data: BoardData | null,
  deskSlug: string | null,
  saved: readonly LocalMilestone[],
  model?: MatchIndex,
) {
  const graph = boardGraph(data, deskSlug);
  for (const node of graph.values()) {
    const row = node.work.find((row) => /milestone/i.test(row.section));
    if (row) {
      node.goal = {
        source: "board",
        domain: row.domain ?? "",
        scope: workCell(row, "scope"),
        excluded: ids(workCell(row, "excludes")),
        support: new Map(),
        title: workCell(row, "what", "title") || node.id,
        due: workCell(row, "due", "target date", "date"),
      };
    } else if (
      !node.item &&
      !node.work.length &&
      node.before.size >= 2 &&
      !node.after.size &&
      /^[a-z][a-z _-]+$/i.test(node.id)
    ) {
      // Legacy board.py omits milestones from JSON. Named sinks retain links but no date or status.
      node.goal = {
        source: "linked",
        domain: "",
        scope: scopes._tag === "Some" ? (scopes.value[node.key] ?? "") : "",
        excluded: [],
        support: new Map(),
        title: node.id.charAt(0).toUpperCase() + node.id.slice(1).replace(/[-_]/g, " "),
        due: "",
      };
    }
  }
  for (const local of saved) {
    if (deskSlug !== null && deskSlug !== local.desk) continue;
    const desk = data?.desks.find((d) => d.slug === local.desk);
    if (!desk) continue;
    const key = boardItemKey(local.desk, local.id);
    const existing = graph.get(key);
    if ((existing?.item || existing?.work.length) && !existing.goal) continue;
    const node: BoardNode = existing ?? {
      key,
      id: local.id,
      desk,
      item: null,
      work: [],
      before: new Set(),
      after: new Set(),
    };
    node.goal = {
      source: existing?.goal?.source ?? "device",
      title: local.title,
      due: local.due,
      domain: local.domain ?? existing?.goal?.domain ?? "",
      scope: local.scope ?? existing?.goal?.scope ?? "",
      excluded: existing?.goal?.excluded ?? [],
      support: new Map(),
      local,
    };
    graph.set(key, node);
  }
  for (const node of graph.values()) {
    const local = node.goal?.local;
    if (!local) continue;
    for (const id of local.requires) {
      const input = graph.get(boardItemKey(local.desk, id));
      if (!input || input === node || (node.after.size && goalPath(graph, input).has(node.key)))
        continue;
      node.before.add(input.key);
      input.after.add(node.key);
    }
  }
  for (const node of graph.values()) {
    if (!node.goal) continue;
    const row = node.work.find((row) => /milestone/i.test(row.section));
    if (!row) continue;
    for (const id of ids(workCell(row, "includes"))) {
      const input = graph.get(boardItemKey(node.desk.slug, id));
      if (
        !input ||
        input.goal ||
        node.before.has(input.key) ||
        goalPath(graph, input).has(node.key)
      )
        continue;
      node.before.add(input.key);
      input.after.add(node.key);
      node.goal.support.set(input.key, { source: "bot", reason: node.goal.scope });
    }
  }
  if (model) {
    for (const node of graph.values()) if (node.goal) linkMatches(graph, node, model);
  }
  return graph;
}

function linkMatches(graph: BoardGraph, goal: BoardNode, model: MatchIndex) {
  if (!goal.goal) return;
  const matches = relatedWork(graph, goal, model);
  const linked = goalPath(graph, goal);
  // Connect the last matching step only. Its prerequisites arrive through the existing path.
  const paths = new Map<string, Map<string, number>>();
  const excluded = [...goal.goal.excluded, ...(goal.goal.local?.excluded ?? [])].map((id) =>
    boardItemKey(goal.desk.slug, id),
  );
  for (const key of matches.keys()) {
    const input = graph.get(key);
    if (!input || input.goal || linked.has(key)) continue;
    const path = goalPath(graph, input);
    if (path.has(goal.key) || excluded.some((k) => path.has(k))) continue;
    paths.set(key, path);
  }
  for (const [key, path] of paths) {
    const input = graph.get(key);
    if (!input) continue;
    if (
      [...paths].some(
        ([other, refs]) => other !== key && refs.has(key) && (!path.has(other) || other < key),
      )
    )
      continue;
    goal.before.add(key);
    input.after.add(goal.key);
    const match = matches.get(key);
    if (match) goal.goal.support.set(key, { source: "match", ...match });
  }
}

export function milestoneBrief(graph: BoardGraph, node: BoardNode) {
  const goal = node.goal;
  if (!goal) return "";
  const ids = (keys: Iterable<string>) =>
    Array.from(keys, (key) => graph.get(key)?.id).filter(Boolean);
  return JSON.stringify(
    {
      desk: node.desk.slug,
      milestone: node.id.replace(/^milestone:/, "milestone-"),
      outcome: goal.title,
      domain: goal.domain,
      scope: goal.scope,
      due: goal.due,
      required: ids([...node.before].filter((key) => !goal.support.has(key))),
      includes: ids([...goal.support].filter(([, v]) => v.source === "bot").map(([key]) => key)),
      excludes: [...new Set([...goal.excluded, ...(goal.local?.excluded ?? [])])],
      suggestionsForReview: [...goal.support].flatMap(([key, v]) =>
        v.source === "match" ? [{ id: graph.get(key)?.id, topic: v.reason }] : [],
      ),
    },
    null,
    2,
  );
}

export function goalPath(graph: BoardGraph, goal: BoardNode) {
  const distance = new Map([[goal.key, 0]]);
  for (const [key, depth] of distance) {
    for (const ref of graph.get(key)?.before ?? []) {
      if (graph.has(ref) && !distance.has(ref)) distance.set(ref, depth + 1);
    }
  }
  return distance;
}

function matches(node: BoardNode, tags: BoardTagFilter) {
  return (
    (node.goal?.domain && boardItemMatchesTags({ domain: node.goal.domain, labels: [] }, tags)) ||
    (node.item && boardItemMatchesTags(node.item.item, tags)) ||
    node.work.some((row) =>
      boardItemMatchesTags({ domain: row.domain ?? null, labels: row.labels ?? [] }, tags),
    )
  );
}

export function visibleBoardGraph(graph: BoardGraph, tags: BoardTagFilter, goal?: BoardNode) {
  if (!goal && !isBoardTagFilterActive(tags)) return graph;
  const included = goal
    ? new Set(goalPath(graph, goal).keys())
    : new Set([...graph.values()].filter((node) => matches(node, tags)).map((node) => node.key));
  if (!goal)
    for (const node of graph.values()) {
      if (node.goal && [...node.before].some((key) => included.has(key))) included.add(node.key);
    }
  const retain = (refs: Set<string>) => new Set([...refs].filter((key) => included.has(key)));
  const visible: BoardGraph = new Map();
  for (const [key, node] of graph)
    if (included.has(key))
      visible.set(key, { ...node, before: retain(node.before), after: retain(node.after) });
  return visible;
}

export function milestones(graph: BoardGraph, tags: BoardTagFilter) {
  return [...graph.values()]
    .filter(
      (node) =>
        node.goal &&
        (!isBoardTagFilterActive(tags) ||
          [...goalPath(graph, node).keys()].some((key) => {
            const n = graph.get(key);
            return n && matches(n, tags);
          })),
    )
    .sort(
      (a, b) =>
        (a.goal?.due || "9999-12-31").localeCompare(b.goal?.due || "9999-12-31", undefined, {
          numeric: true,
        }) ||
        a.desk.name.localeCompare(b.desk.name) ||
        nodeTitle(a).localeCompare(nodeTitle(b)),
    );
}

export function goalDate(text: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(text)) return text;
  const date = new Date(text + "T12:00:00");
  return Number.isNaN(date.getTime())
    ? text
    : date.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
      });
}

export function arrangeGoal(graph: BoardGraph, goal: BoardNode) {
  const linked = goalPath(graph, goal);
  const depths = new Map([[goal.key, 0]]);
  const pending = new Map<string, number>();
  for (const [key, depth] of depths) {
    const node = graph.get(key);
    if (!node) continue;
    for (const ref of node.before) {
      if (node.goal?.support.has(ref) || !graph.has(ref)) continue;
      if (!depths.has(ref)) depths.set(ref, depth + 1);
      pending.set(ref, (pending.get(ref) ?? 0) + 1);
    }
  }
  const queue = pending.has(goal.key) ? [] : [goal.key];
  const next = new Map<string, string>();
  const longest = new Map([[goal.key, 0]]);
  let start = goal.key;
  for (const key of queue) {
    const node = graph.get(key);
    if (!node) continue;
    const depth = (longest.get(key) ?? 0) + 1;
    for (const ref of node.before) {
      if (node.goal?.support.has(ref) || !depths.has(ref)) continue;
      if (depth > (longest.get(ref) ?? 0)) {
        longest.set(ref, depth);
        next.set(ref, key);
      }
      const left = (pending.get(ref) ?? 0) - 1;
      pending.set(ref, left);
      if (left !== 0) continue;
      queue.push(ref);
      const distance = longest.get(ref) ?? 0;
      depths.set(ref, distance);
      if (distance > (longest.get(start) ?? 0)) start = ref;
    }
  }
  const cyclic = queue.length !== depths.size;
  const critical = new Set<string>();
  if (!cyclic && start !== goal.key) {
    for (let key: string | undefined = start; key; key = next.get(key)) critical.add(key);
  }
  const last = Math.max(...depths.values());
  const rows = new Map<number, number>();
  const points = [...depths]
    .sort(
      ([left, a], [right, b]) => b - a || Number(critical.has(right)) - Number(critical.has(left)),
    )
    .flatMap(([key, depth]) => {
      const node = graph.get(key);
      if (!node) return [];
      const row = rows.get(depth) ?? 0;
      rows.set(depth, row + 1);
      return [{ node, x: last - depth, y: row }];
    });
  const index = new Map(points.map((point) => [point.node.key, point]));
  const edges = points.flatMap((from) =>
    [...from.node.after].flatMap((key) => {
      const to = index.get(key);
      if (!to || to.node.goal?.support.has(from.node.key)) return [];
      return [
        { from, to, critical: critical.has(from.node.key) && next.get(from.node.key) === key },
      ];
    }),
  );
  const supporting = [...linked.keys()].flatMap((key) => {
    const node = graph.get(key);
    return !depths.has(key) && node ? [node] : [];
  });
  edges.sort((left, right) => Number(left.critical) - Number(right.critical));
  return { points, edges, critical, cyclic, supporting };
}

export function milestoneClusters(graph: BoardGraph, goals: BoardNode[], visible = graph) {
  const remaining = new Map(visible);
  const clusters = goals.map((goal) => {
    const route = arrangeGoal(graph, goal);
    for (const { node } of route.points) remaining.delete(node.key);
    for (const node of route.supporting) remaining.delete(node.key);
    const steps = route.points
      .filter(({ node }) => node.key !== goal.key && visible.has(node.key))
      .map(({ node }) => node);
    return {
      goal,
      steps,
      requiredCount: route.points.length - 1,
      supporting: route.supporting.filter((node) => visible.has(node.key)),
      critical: route.critical,
    };
  });
  return { clusters, other: [...remaining.values()] };
}
