import { randomUUID } from "~/lib/utils";
import { useGT } from "gt-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Textarea } from "~/components/ui/textarea";
import { Input } from "~/components/ui/input";
import { boardItemKey, boardTagFacets } from "./board.logic";
import type { BoardDesk } from "./boardData";
import { nodeTitle, type BoardGraph, type BoardNode } from "./boardMap";
import type { MatchIndex } from "./milestoneMatching";
import { goalPath, projectGraph, type LocalMilestone } from "./boardMilestones";
import { BoardHeaderMenu } from "./boardRows";

export function MilestoneEditor({
  desks,
  initialDesk,
  initialDomain,
  model,
  saved,
  unavailable,
  graph,
  target,
  onClose,
  onSave,
  onRemove,
}: {
  desks: readonly BoardDesk[];
  initialDomain: string | undefined;
  initialDesk: string | undefined;
  saved: readonly LocalMilestone[];
  model: MatchIndex | undefined;
  unavailable: boolean;
  graph: BoardGraph;
  target: BoardNode | null;
  onClose: () => void;
  onSave: (goal: LocalMilestone) => void;
  onRemove: () => void;
}) {
  const gt = useGT();
  const goal = target?.goal;
  const [desk, setDesk] = useState(target?.desk.slug ?? initialDesk ?? desks[0]?.slug ?? "");
  const domains = boardTagFacets({ desks, built: "" }, desk).domains;
  const [domain, setDomain] = useState(
    goal?.domain ??
      target?.item?.item.domain ??
      target?.work[0]?.domain ??
      (domains.some((d) => d.domain.slug === initialDomain) ? (initialDomain ?? "") : ""),
  );
  const [title, setTitle] = useState(goal?.title ?? "");
  const [due, setDue] = useState(goal?.due?.match(/^\d{4}-\d\d-\d\d$/)?.[0] ?? "");
  const [scope, setScope] = useState(goal?.scope ?? "");
  const [auto, setAuto] = useState(goal?.local?.auto ?? true);
  const [excluded, setExcluded] = useState<readonly string[]>(goal?.local?.excluded ?? []);
  const [query, setQuery] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [picked, setPicked] = useState<readonly string[]>(
    goal?.local?.requires ?? (target && !goal ? [target.id] : []),
  );
  const options = [...graph.values()].filter(
    (node) =>
      node.desk.slug === desk &&
      (node.goal || node.item || node.work.length) &&
      (!goal ||
        !target ||
        (node.key !== target.key &&
          (!target.after.size || !goalPath(graph, node).has(target.key)))),
  );
  const draft: LocalMilestone = {
    desk,
    id: goal && target ? target.id : "milestone:draft",
    title: title.trim(),
    due,
    domain,
    scope: scope.trim(),
    auto,
    requires: picked,
    excluded,
  };
  const fixedLinks =
    goal && target
      ? projectGraph({ desks, built: "" }, desk, []).get(target.key)?.before
      : undefined;
  const preview = projectGraph(
    { desks, built: "" },
    desk,
    [...saved.filter((old) => old.desk !== desk || old.id !== draft.id), draft],
    model,
  );
  const result = preview.get(boardItemKey(desk, draft.id));
  const linked = result?.before ?? new Set<string>();
  const priority = (n: BoardNode) =>
    excluded.includes(n.id) || result?.goal?.support.get(n.key)?.source === "match"
      ? 3
      : linked.has(n.key)
        ? 2
        : Number(!!n.goal);
  const matches = options
    .toSorted((a, b) => priority(b) - priority(a))
    .filter((node) =>
      (node.id + " " + nodeTitle(node)).toLowerCase().includes(query.trim().toLowerCase()),
    );
  const missing = picked.filter((id) => !graph.has(boardItemKey(desk, id)));
  const count = [...(result?.goal?.support.values() ?? [])].filter(
    (link) => link.source === "match",
  ).length;
  const submit = () =>
    onSave({ ...draft, id: goal && target ? target.id : "milestone-" + randomUUID() });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="[&_button:enabled]:cursor-pointer">
        <DialogHeader>
          <DialogTitle>{goal ? gt`Edit milestone` : gt`Add milestone`}</DialogTitle>
          <DialogDescription>{gt`Matches update on this device as the Board changes. Only required work counts as a blocker.`}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label className="flex flex-col gap-1.5 text-sm">
            {gt`Milestone name`}
            <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">
              {gt`Project`}
              {target || desks.length === 1 ? (
                <span className="truncate py-1.5">{target?.desk.name ?? desks[0]?.name}</span>
              ) : (
                <BoardHeaderMenu
                  label={gt`Project`}
                  value={desk}
                  options={desks.map((d) => ({ label: d.name, value: d.slug }))}
                  onChange={(next) => {
                    if (next !== desk) {
                      setDesk(next);
                      setDomain("");
                      setPicked([]);
                      setExcluded([]);
                      setQuery("");
                    }
                  }}
                />
              )}
            </div>
            {(domains.length > 0 || domain) && (
              <div className="min-w-0">
                <BoardHeaderMenu
                  compact
                  label={gt`Filter by domain`}
                  value={domain}
                  options={[
                    {
                      value: "",
                      label: gt({ context: "board filter for every domain's items" })`All domains`,
                    },
                    ...domains.map(({ domain }) => ({ value: domain.slug, label: domain.label })),
                    ...(domain && !domains.some((d) => d.domain.slug === domain)
                      ? [{ value: domain, label: domain }]
                      : []),
                  ]}
                  onChange={setDomain}
                />
              </div>
            )}
            <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">
              {gt`Target date`}
              <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </label>
          </div>
          <label className="flex flex-col gap-1.5 text-sm">
            {gt`What does success look like?`}
            <Textarea
              rows={2}
              value={scope}
              maxLength={320}
              placeholder={gt`Optional topics, separated by commas`}
              onChange={(e) => setScope(e.target.value)}
            />
          </label>
          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={auto} onCheckedChange={(on) => setAuto(Boolean(on))} />
              {gt`Link related work automatically`}
              {auto && (
                <span role="status" className="ml-auto text-xs text-muted-foreground">
                  {unavailable
                    ? gt`Model unavailable`
                    : !model
                      ? gt`Loading…`
                      : count === 1
                        ? gt`1 AI match`
                        : gt`${{ count }} AI matches`}
                </span>
              )}
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="sr-only">{gt`Search the map`}</span>
              <Input
                size="sm"
                placeholder={gt`Search the map`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="max-h-56 overflow-y-auto">
              {missing.map((id) => (
                <button
                  className="block w-full text-left text-xs text-muted-foreground"
                  type="button"
                  key={id}
                  onClick={() => setPicked(picked.filter((v) => v !== id))}
                >
                  {id} · {gt`No longer on the board`} · {gt`Remove`}
                </button>
              ))}
              {matches.map((node) => {
                const support = result?.goal?.support.get(node.key);
                const matched = support?.source === "match";
                const ignored = excluded.includes(node.id);
                const fixed = fixedLinks?.has(node.key) ?? false;
                return (
                  <div key={node.key} className="flex items-center gap-1">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-md p-2 text-sm hover:bg-accent has-disabled:cursor-default">
                      <Checkbox
                        disabled={fixed}
                        checked={linked.has(node.key)}
                        onCheckedChange={(on) => {
                          if (on) {
                            setExcluded(excluded.filter((id) => id !== node.id));
                            setPicked([...picked, node.id]);
                          } else {
                            setPicked(picked.filter((id) => id !== node.id));
                            if (matched || auto) setExcluded([...excluded, node.id]);
                          }
                        }}
                      />
                      <span className="min-w-0">
                        <span className="line-clamp-2 leading-5">
                          {support?.excerpt ?? nodeTitle(node)}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {node.goal ? gt`Milestone` : node.id} ·{" "}
                          {matched ? (
                            <span className="text-foreground">
                              {gt`AI match`} · {support.reason}
                            </span>
                          ) : fixed ? (
                            gt`From the Board`
                          ) : ignored ? (
                            gt`Excluded`
                          ) : picked.includes(node.id) ? (
                            gt`Required`
                          ) : (
                            gt`Mark as required`
                          )}
                        </span>
                      </span>
                    </label>
                    {matched && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setPicked([...picked, node.id])}
                      >{gt`Require`}</Button>
                    )}
                    {ignored && !fixed && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setExcluded(excluded.filter((id) => id !== node.id))}
                      >{gt`Reset`}</Button>
                    )}
                  </div>
                );
              })}
              {!matches.length && (
                <p className="py-3 text-xs text-muted-foreground">{gt`No matches`}</p>
              )}
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          {goal?.local && (
            <Button variant="ghost" onClick={() => (confirm ? onRemove() : setConfirm(true))}>
              {confirm
                ? gt`Confirm removal`
                : goal.source === "device"
                  ? gt`Remove milestone`
                  : gt`Reset changes`}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>{gt`Cancel`}</Button>
          <Button disabled={!title.trim() || !desk} onClick={submit}>{gt`Save`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
