import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { AsyncResult, Atom } from "effect/reactivity";
import { readEmbeddings } from "./boardEmbeddings";
import modelUrl from "./potion-8m-q8.bin?url";
import { workIndex } from "./milestoneMatching";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  ArrowDownRightIcon,
  ArrowRightIcon,
  FlagIcon,
  CopyIcon,
  CheckIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { boardItemKey, NO_TAG_FILTER, plainBoardText, type BoardTagFilter } from "./board.logic";
import type { BoardData } from "./boardData";
import { boardGraph, mapKind, nodeTitle, workCell, waitingOwner, type BoardNode } from "./boardMap";
import {
  projectGraph,
  milestoneBrief,
  goalDate,
  goalPath,
  LocalMilestones,
  milestones,
  visibleBoardGraph,
} from "./boardMilestones";
import { MilestoneEditor } from "./MilestoneEditor";
import { BoardHeaderMenu } from "./boardRows";
import { IconAction } from "./boardPanels";

import { colors, useKinds, MapOverview, MilestonePath } from "./BoardMapCanvas";

const modelAtom = Atom.make(
  Effect.gen(function* () {
    const response = yield* HttpClient.get(modelUrl);
    const data = yield* response.arrayBuffer;
    return yield* Effect.try({
      try: () => readEmbeddings(data),
      catch: () => "InvalidModel" as const,
    });
  }).pipe(Effect.provide(FetchHttpClient.layer)),
).pipe(Atom.setIdleTTL(5 * 60_000), Atom.withLabel("board:milestone-model"));

const emptyGoals: typeof LocalMilestones.Type = [];

export function BoardMapView(props: {
  data: BoardData | null;
  source: string;
  goalKey: string | undefined;
  onGoal: (key?: string) => void;
  desk: string | null;
  scope: string;
  tags: BoardTagFilter;
  onOpen: (key: string) => void;
  selectedKey: string | undefined;
  panelOpen: boolean;
  onExpand: (key?: string) => void;
}) {
  const gt = useGT();
  const kinds = useKinds();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [pinned, setPinned] = useLocalStorage(
    "t3code:fork:board-pin:" + props.scope,
    "",
    Schema.String,
  );

  const [query, setQuery] = useState("");
  const [saved, save] = useLocalStorage(
    "t3code:fork:milestones:" + props.source,
    emptyGoals,
    LocalMilestones,
  );
  const [editor, edit] = useState<BoardNode | null | undefined>(undefined);
  const desks = props.data?.desks.filter((d) => props.desk === null || d.slug === props.desk) ?? [];
  const loading = useAtomValue(modelAtom);
  const model = AsyncResult.isSuccess(loading)
    ? workIndex(boardGraph(props.data, props.desk), loading.value)
    : undefined;
  const complete = projectGraph(props.data, props.desk, saved, model);
  const desired = complete.get(props.goalKey ?? "");
  const goal = desired?.goal ? desired : undefined;
  const goals = milestones(complete, goal ? NO_TAG_FILTER : props.tags);
  const graph = visibleBoardGraph(complete, props.tags, goal);
  const unlisted =
    goal?.goal?.local?.requires.filter((id) => !complete.has(boardItemKey(goal.desk.slug, id))) ??
    [];
  const pin = graph.get(pinned);
  const focus = graph.get(props.selectedKey ?? "");
  const pick = (node: BoardNode) => {
    props.onExpand(node.key);
    setQuery("");
  };
  const editorDialog = editor !== undefined && (
    <MilestoneEditor
      desks={desks}
      initialDesk={goal?.desk.slug}
      initialDomain={props.tags.domains.length === 1 ? props.tags.domains[0] : undefined}
      saved={saved}
      model={model}
      unavailable={AsyncResult.isFailure(loading)}
      graph={complete}
      target={editor}
      onClose={() => edit(undefined)}
      onSave={(entry) => {
        save((current) => [
          ...current.filter((old) => old.desk !== entry.desk || old.id !== entry.id),
          entry,
        ]);
        edit(undefined);
        props.onGoal(boardItemKey(entry.desk, entry.id));
      }}
      onRemove={() => {
        if (editor)
          save((current) =>
            current.filter((old) => old.desk !== editor.desk.slug || old.id !== editor.id),
          );
        edit(undefined);
        props.onGoal();
      }}
    />
  );
  const evidence = focus && goal?.goal?.support.get(focus.key);
  const inferred = [...(goal?.goal?.support.values() ?? [])].filter(
    (s) => s.source === "match",
  ).length;
  const add = desks.length > 0 && (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={gt`Add milestone`}
      title={gt`Add milestone`}
      onClick={() => edit(null)}
    >
      <PlusIcon />
    </Button>
  );
  const canvas = goal ? (
    <MilestonePath key={goal.key} graph={graph} goal={goal} selected={focus} onPick={pick} />
  ) : (
    <MapOverview
      complete={complete}
      goals={goals}
      onGoal={props.onGoal}
      graph={graph}
      selected={focus}
      onPick={pick}
    />
  );
  const matches = !query
    ? []
    : [...graph.values()].filter((node) =>
        [nodeTitle(node), node.id, node.desk.name]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      );
  return (
    <section className="board-map flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      {editorDialog}
      <div className="flex flex-wrap items-center gap-2">
        <BoardHeaderMenu
          label={gt`Milestones`}
          compact
          value={goal?.key ?? ""}
          options={[
            { value: "", label: gt`All work` },
            ...goals.map((node) => ({
              value: node.key,
              label: node.desk.name + " / " + nodeTitle(node),
            })),
          ]}
          onChange={(value) => {
            setQuery("");
            props.onGoal(value || undefined);
          }}
        />
        {goal && (
          <IconAction label={gt`Edit milestone`} onClick={() => edit(goal)}>
            <PencilIcon />
          </IconAction>
        )}
        {goal && (
          <IconAction
            label={isCopied ? gt`Copied` : gt`Copy milestone for bot`}
            onClick={() => copyToClipboard(milestoneBrief(complete, goal), undefined)}
          >
            {isCopied ? <CheckIcon /> : <CopyIcon />}
          </IconAction>
        )}
        {add}
        {props.goalKey && (
          <Button size="xs" variant="outline" onClick={() => props.onGoal()}>
            <XIcon />
            {gt`All work`}
          </Button>
        )}
        <div className="relative z-10 flex min-w-0 items-center gap-2">
          <SearchIcon className="size-4 text-muted-foreground" />
          <Input
            size="sm"
            aria-label={gt`Search the map`}
            placeholder={gt`Search the map`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                e.stopPropagation();
              }
              if (e.key === "Enter" && matches[0]) pick(matches[0]);
            }}
          />
          {query && (
            <div className="absolute top-full mt-1 max-h-64 w-80 max-w-[70vw] overflow-auto rounded-xl border border-border bg-popover p-1 shadow-xl">
              {!matches.length && <p className="p-3 text-xs">{gt`No matches`}</p>}
              {matches.map((node) => (
                <button
                  key={node.key}
                  type="button"
                  className="block w-full truncate rounded-lg p-2 text-left text-xs hover:bg-accent"
                  onClick={() => pick(node)}
                >
                  {node.goal ? node.desk.name : node.id} · {nodeTitle(node)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {unlisted.length > 0 && (
        <button
          type="button"
          onClick={() => edit(goal)}
          className="truncate text-left text-xs text-warning-foreground hover:underline"
        >
          {gt`No longer on the board`} · {unlisted.join(", ")}
        </button>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-background @3xl/board:flex-row">
        <div
          key={goal ? `path:${goal.key}` : "overview"}
          className="min-h-0 min-w-0 flex-1 overflow-auto board-sky p-4 @3xl/board:p-6"
        >
          <div className="mb-4 text-sm text-muted-foreground">
            {goal ? (
              <span>
                {goal.desk.name} / <strong className="text-foreground">{nodeTitle(goal)}</strong> ·{" "}
                {gt`${{ count: graph.size - 1 }} linked`}
                {goal.goal?.due && " · " + goalDate(goal.goal.due)}
                {inferred > 0 && (
                  <button
                    type="button"
                    className="pointer-events-auto ml-2 text-foreground underline decoration-dotted underline-offset-4"
                    onClick={() => edit(goal)}
                  >
                    {inferred === 1 ? gt`1 AI match` : gt`${{ count: inferred }} AI matches`}
                  </button>
                )}
              </span>
            ) : (
              <>
                <strong className="text-foreground">{gt`Milestones`}</strong> · {goals.length}
              </>
            )}
          </div>
          {graph.size ? (
            canvas
          ) : (
            <div className="text-sm text-muted-foreground">{gt`No matching Board items.`}</div>
          )}
        </div>
        {focus && !props.panelOpen && (
          <aside
            key={focus.key}
            className="flex max-h-[46%] min-h-0 flex-col gap-4 overflow-y-auto border-border bg-card p-5 text-foreground @3xl/board:max-h-full @3xl/board:w-80 @3xl/board:border-l"
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="min-w-0 truncate">
                {focus.desk.name}
                {focus.item && " · " + focus.id}
              </span>
              <IconAction label={gt`Show all`} onClick={() => props.onExpand()}>
                <XIcon />
              </IconAction>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium" style={{ color: colors[mapKind(focus)] }}>
                {kinds[mapKind(focus)]}
              </span>
              <h2 className="text-base leading-snug font-semibold break-words">
                {focus.item || focus.goal ? nodeTitle(focus) : focus.id}
              </h2>
              {focus.item && (
                <p className="text-sm leading-relaxed text-foreground/85">
                  {plainBoardText(focus.item.item.summary)}
                </p>
              )}
              {evidence?.source === "match" && !focus.item && (
                <p className="border-l border-board-goal pl-3 text-sm text-foreground/85">
                  {gt`AI match`} · {evidence.reason}
                </p>
              )}
              {focus.work
                .toSorted(
                  (a, b) =>
                    Number(
                      workCell(b, "what", "what for", "title").startsWith(evidence?.excerpt ?? ""),
                    ) -
                    Number(
                      workCell(a, "what", "what for", "title").startsWith(evidence?.excerpt ?? ""),
                    ),
                )
                .filter((row) => !focus.goal || !/milestone/i.test(row.section))
                .map((row) => (
                  <div key={JSON.stringify(row.cells)} className="space-y-1">
                    <p className="text-xs text-muted-foreground">
                      {[
                        ...(/waiting/i.test(row.section)
                          ? [
                              {
                                you: gt`With you`,
                                shared: gt`Shared with you`,
                                others: gt`Waiting on others`,
                              }[waitingOwner(row).group],
                              waitingOwner(row).others,
                            ]
                          : [row.section, workCell(row, "who")]),
                        workCell(row, "cost / time", "spend/time", "estimate", "time"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="text-sm leading-relaxed break-words text-foreground/85">
                      {workCell(row, "what", "what for", "title")}
                    </p>
                  </div>
                ))}
              {focus.goal && (
                <p className="text-xs text-muted-foreground">
                  {[
                    goalDate(focus.goal.due),
                    focus.goal.source === "linked" && !focus.goal.local
                      ? gt`Linked target`
                      : focus.goal.local
                        ? gt`On this device`
                        : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              {focus.goal?.scope && (
                <p className="text-sm text-foreground/85">{focus.goal.scope}</p>
              )}
              {focus.goal && focus.key !== goal?.key && (
                <Button size="sm" variant="outline" onClick={() => props.onGoal(focus.key)}>
                  <FlagIcon />
                  {gt`View path`}
                </Button>
              )}
              {!focus.goal && !focus.item && !focus.work.length && (
                <p className="text-xs text-muted-foreground">{gt`This reference has no work record. Its status is unknown.`}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {focus.item && (
                <Button size="sm" onClick={() => props.onOpen(focus.key)}>
                  {gt`Open item`}
                  <ArrowRightIcon />
                </Button>
              )}
              {(focus.goal || focus.item || focus.work.length) && focus.key !== goal?.key ? (
                <Button size="sm" variant="ghost" onClick={() => edit(complete.get(focus.key))}>
                  <FlagIcon />
                  {focus.goal ? gt`Edit milestone` : gt`Add milestone`}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setPinned(pin === focus ? "" : focus.key)}
              >
                {pin === focus ? <PinOffIcon /> : <PinIcon />}
                {pin === focus ? gt`Unpin` : gt`Pin on Home`}
              </Button>
            </div>
            {!goal &&
              !focus.goal &&
              goals
                .filter((m) => !focus.after.has(m.key) && goalPath(complete, m).has(focus.key))
                .map((m) => (
                  <button
                    type="button"
                    key={m.key}
                    className="flex items-center gap-2 border-t border-border pt-3 text-left text-sm hover:underline"
                    onClick={() => props.onGoal(m.key)}
                  >
                    <FlagIcon className="size-4 shrink-0 text-board-goal" />
                    {gt`Leads to`} {nodeTitle(m)}
                    <ArrowRightIcon className="ml-auto size-4 shrink-0" />
                  </button>
                ))}
            {!focus.before.size && !focus.after.size && (
              <p className="text-xs text-muted-foreground">{gt`No dependencies recorded for this item.`}</p>
            )}
            {(["before", "after"] as const).flatMap((direction) => {
              const links = [...focus[direction]].flatMap((key) => {
                const next = graph.get(key);
                if (!next) return [];
                const support =
                  direction === "before"
                    ? focus.goal?.support.get(key)
                    : next.goal?.support.get(focus.key);
                return [{ next, support }];
              });
              return [false, true].map((soft) => {
                const group = links.filter((link) => Boolean(link.support) === soft);
                if (!group.length) return null;
                return (
                  <section
                    key={direction + String(soft)}
                    className="space-y-1 border-t border-border pt-3"
                  >
                    <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                      {soft
                        ? direction === "before"
                          ? gt`Supporting work`
                          : gt`Contributes to`
                        : direction === "before"
                          ? gt`Blocked by`
                          : gt`Unblocks`}
                    </h3>
                    {group.map(({ next, support }) => (
                      <button
                        key={next.key}
                        type="button"
                        className="flex w-full items-start gap-2 rounded-lg px-1 py-1.5 text-left text-sm hover:bg-accent"
                        onClick={() => pick(next)}
                      >
                        <ArrowDownRightIcon
                          className="mt-0.5 size-4 shrink-0"
                          style={{ color: colors[mapKind(next)] }}
                        />
                        <span className="min-w-0">
                          <span className="line-clamp-2">{nodeTitle(next)}</span>
                          {support?.source === "match" && (
                            <span className="mt-1 block text-xs text-muted-foreground">
                              {gt`AI match`} · {support.reason}
                            </span>
                          )}
                        </span>
                      </button>
                    ))}
                  </section>
                );
              });
            })}
          </aside>
        )}
      </div>
    </section>
  );
}
