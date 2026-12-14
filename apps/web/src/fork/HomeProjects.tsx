import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, ChevronDownIcon, CircleIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";

import { boardThreadKey } from "./board.logic";
import {
  checkpoints,
  type homeProjectLinks,
  homeProjects,
  HomePlans,
  type HomeLink,
  type HomePlan,
  type HomeProjectRow,
} from "./homeProjects.logic";

type OpenThread = (thread: EnvironmentThreadShell) => void;
const emptyPlans: typeof HomePlans.Type = {};

function LinkStatus({ link }: { link: HomeLink }) {
  const gt = useGT();
  const pr = link.snapshot;
  if (!pr) return link.boardStatus || gt`Status unknown`;
  if (pr.mergeability === "conflicting") return gt`Conflicts`;
  if (pr.checksState === "failing") return gt`Checks failing`;
  if (pr.reviewDecision === "changes-requested") return gt`Changes requested`;
  if (pr.isDraft) return gt`Draft`;
  if (pr.checksState === "pending") return gt`Checks pending`;
  if (pr.reviewDecision === "review-required") return gt`Review needed`;
  if (pr.reviewDecision === "approved") return gt`Approved`;
  return gt`Open`;
}

function LinkList({ title, links }: { title: string; links: readonly HomeLink[] }) {
  const gt = useGT();
  return (
    <div className="min-w-0">
      <h4 className="mb-1 text-xs font-semibold">{title}</h4>
      {links.length === 0 && <p className="text-xs text-muted-foreground">{gt`None linked`}</p>}
      {links.map((link) => (
        <a
          key={link.key}
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            const api = readLocalApi();
            if (!api || event.metaKey || event.ctrlKey || event.shiftKey) return;
            event.preventDefault();
            void api.shell.openExternal(link.url);
          }}
          className="group flex items-center gap-2 border-t border-border/75 py-2 text-xs hover:bg-accent/40"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="font-mono break-all text-info-foreground group-hover:underline dark:text-board-later">
              {link.label}
            </span>
            <span className="wrap-anywhere">{link.title}</span>
          </span>
          <span className="max-w-1/3 text-right text-2xs wrap-anywhere text-muted-foreground">
            <LinkStatus link={link} />
          </span>
          <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </a>
      ))}
    </div>
  );
}

function ProjectCard({
  project,
  selected,
  toggle,
}: {
  project: HomeProjectRow;
  selected: boolean;
  toggle: () => void;
}) {
  const gt = useGT();
  const { name, plan, stage, prs, tickets, unknownPrs } = project;
  const stages = {
    scope: gt`Planning`,
    build: gt`Building`,
    qa: gt`Testing`,
    rollout: gt`Ready to roll out`,
    analytics: gt`Live · verifying`,
    complete: gt`Complete`,
  };
  const priority = plan?.priority;
  return (
    <button
      type="button"
      aria-expanded={selected}
      onClick={toggle}
      className={cn(
        "flex min-w-0 cursor-pointer flex-col gap-2.5 rounded-xl border border-border bg-linear-to-br from-current/5 to-transparent p-3.5 text-left text-xs hover:border-current/50 aria-expanded:border-current/80",
        stage === "complete"
          ? "text-success-foreground dark:text-board-active"
          : priority === "1"
            ? "text-warning-foreground dark:text-board-decision"
            : "text-info-foreground dark:text-board-later",
      )}
    >
      <span className="flex w-full flex-wrap items-center gap-2">
        {priority && (
          <span className="rounded bg-current/10 px-1.5 py-0.5 font-mono">{priority}</span>
        )}
        <span className="min-w-0 flex-1 text-sm font-semibold wrap-anywhere text-foreground">
          {name}
        </span>
        {plan?.due && (
          <time dateTime={plan.due} className="text-2xs tabular-nums">
            {plan.due}
          </time>
        )}
      </span>
      <span className="mt-auto flex w-full flex-col gap-1.5">
        <span className="flex justify-between gap-1.5 font-medium">
          <span>{stage ? stages[stage] : gt`Stage unknown`}</span>
          {plan?.verified && (
            <span className="font-mono">
              {plan.verified.length}/{checkpoints.length}
            </span>
          )}
        </span>
        <span className="flex gap-1" aria-hidden>
          {checkpoints.map((step) => (
            <span
              key={step}
              className={cn(
                "h-1 flex-1 rounded-sm",
                plan?.verified?.includes(step) ? "bg-current" : "bg-foreground/12",
              )}
            />
          ))}
        </span>
      </span>
      {plan?.next && <span className="text-xs wrap-anywhere text-foreground">{plan.next}</span>}
      <span className="flex w-full flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
        <span>
          {gt`Active PRs`} {prs.length}
        </span>
        <span>·</span>
        <span>
          {gt`Linear tickets`} {tickets.length}
        </span>
        {!!unknownPrs.length && (
          <span>
            · {gt`Unknown PR status`} {unknownPrs.length}
          </span>
        )}
        <ChevronDownIcon className={cn("ml-auto size-3.5", selected && "rotate-180")} />
      </span>
    </button>
  );
}

function ProjectDetail({
  project,
  save,
  openThread,
  close,
}: {
  project: HomeProjectRow;
  save: (plan: HomePlan) => void;
  openThread: OpenThread;
  close: () => void;
}) {
  const gt = useGT();
  const { name, threads, plan, prs, tickets, unknownPrs, kept } = project;
  const labels = {
    scope: gt`Scope`,
    build: gt`Build`,
    qa: gt`QA`,
    rollout: gt`Full production rollout`,
    analytics: gt`Analytics verified`,
  };
  const verified = plan?.verified ?? [];
  const update = (change: Partial<HomePlan>) =>
    save({ priority: "", due: "", next: "", verified: null, ...plan, ...change });
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card/40 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold wrap-anywhere">{name}</h3>
        <Button size="icon-xs" variant="ghost" aria-label={gt`Close project`} onClick={close}>
          <XIcon />
        </Button>
      </div>
      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
        <label className="flex w-20 flex-col gap-1">
          {gt`Priority`}
          <Input
            size="compact"
            type="number"
            min={1}
            readOnly={kept}
            value={plan?.priority ?? ""}
            onChange={(e) => {
              if (e.target.validity.valid) update({ priority: e.target.value });
            }}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1">
          {gt`Deadline`}
          <Input
            type="date"
            size="compact"
            readOnly={kept}
            value={plan?.due ?? ""}
            onChange={(e) => update({ due: e.target.value })}
          />
        </label>
        <label className="flex min-w-0 flex-auto flex-col gap-1">
          {gt`Next step`}
          <Input
            size="compact"
            maxLength={150}
            readOnly={kept}
            value={plan?.next ?? ""}
            onChange={(e) => update({ next: e.target.value })}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {checkpoints.map((step) => {
          const checked = verified.includes(step);
          return (
            <Button
              key={step}
              variant={checked ? "outline" : "ghost"}
              size="xs"
              aria-pressed={checked}
              disabled={kept}
              onClick={() =>
                update({
                  verified: checked ? verified.filter((s) => s !== step) : [...verified, step],
                })
              }
            >
              {checked ? <CheckIcon /> : <CircleIcon />}
              {labels[step]}
            </Button>
          );
        })}
        {plan?.verified && !kept && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => update({ verified: null })}
          >{gt`Reset stage`}</Button>
        )}
      </div>
      <p className="text-2xs text-muted-foreground">
        {kept
          ? gt`The project thread keeps this plan on the Board. Ask it to change anything here.`
          : gt`Mark each checkpoint when verified. All five are required for completion. Changes stay on this device.`}
      </p>
      <div className="grid min-w-0 gap-4 @xl/work:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <LinkList title={gt`Active PRs`} links={prs} />
          {!!unknownPrs.length && <LinkList title={gt`Unknown PR status`} links={unknownPrs} />}
        </div>
        <LinkList title={gt`Linear tickets`} links={tickets} />
      </div>
      {!!threads.length && (
        <details className="min-w-0 text-xs">
          <summary className="cursor-pointer font-medium">
            {gt`Threads`} ({threads.length})
          </summary>
          {threads.map((thread) => (
            <button
              key={boardThreadKey(thread)}
              type="button"
              className="mt-1 flex w-full cursor-pointer items-center justify-between gap-2 rounded py-1 text-left wrap-anywhere hover:bg-accent"
              onClick={() => openThread(thread)}
            >
              {thread.title}
              <ArrowUpRightIcon className="size-3.5 shrink-0" />
            </button>
          ))}
        </details>
      )}
    </div>
  );
}

export function HomeProjects({
  links,
  scope,
  projectNames,
  openThread,
  focus,
  onCloseFocus,
}: {
  links: ReturnType<typeof homeProjectLinks>;
  scope: string;
  projectNames: ReadonlyMap<string, string>;
  openThread: OpenThread;
  focus?: "prs" | "tickets" | undefined;
  onCloseFocus?: () => void;
}) {
  const gt = useGT();
  const [plans, save] = useLocalStorage(
    "t3code:fork:work-projects:" + scope,
    emptyPlans,
    HomePlans,
  );
  const [selected, select] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const projects = homeProjects(links, projectNames, plans);
  const current = projects.find((project) => project.key === selected);
  return (
    <section className="@container/work flex min-w-0 flex-col gap-2.5">
      {focus && (
        <div className="mb-2 flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card/40 p-3.5">
          <div className="flex min-w-0 items-start gap-2">
            <div className="min-w-0 flex-1">
              <LinkList
                title={focus === "prs" ? gt`Active PRs` : gt`Linear tickets`}
                links={links[focus]}
              />
            </div>
            {onCloseFocus && (
              <Button size="icon-xs" variant="ghost" aria-label={gt`Close`} onClick={onCloseFocus}>
                <XIcon />
              </Button>
            )}
          </div>
          {focus === "prs" && !!links.unknownPrs.length && (
            <LinkList title={gt`Unknown PR status`} links={links.unknownPrs} />
          )}
        </div>
      )}
      <h2 className="flex flex-wrap items-baseline gap-3 text-base font-semibold">
        {gt`Projects`}
        <span className="text-xs font-normal text-muted-foreground">{gt`By priority`}</span>
      </h2>
      {!projects.length && (
        <p className="text-xs text-muted-foreground">{gt`No active projects in this view.`}</p>
      )}
      <div className="grid gap-2.5 @md/work:grid-cols-2 @2xl/work:grid-cols-3">
        {(showAll ? projects : projects.slice(0, 3)).map((project) => (
          <ProjectCard
            key={project.key}
            project={project}
            selected={project === current}
            toggle={() => select(project === current ? null : project.key)}
          />
        ))}
      </div>
      {projects.length > 3 && (
        <div>
          <Button
            variant="ghost-muted"
            size="sm"
            onClick={() => {
              if (showAll) select(null);
              setShowAll(!showAll);
            }}
          >
            {showAll
              ? gt`Show fewer projects`
              : gt`Show all ${{ count: projects.length }} projects`}
          </Button>
        </div>
      )}
      {current && (
        <ProjectDetail
          key={current.key}
          project={current}
          save={(plan) => save((old) => ({ ...old, [current.key]: plan }))}
          openThread={openThread}
          close={() => select(null)}
        />
      )}
    </section>
  );
}
