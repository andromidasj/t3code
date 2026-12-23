import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleIcon,
  HourglassIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";

import { boardThreadKey } from "./board.logic";
import type { BoardChunkState } from "./boardData";
import { BoardFoldButton, BoardSectionTitle } from "./boardRows";
import {
  checkpoints,
  chunkProgress,
  type homeProjectLinks,
  homeProjects,
  HomePlans,
  type HomeLink,
  type HomePlan,
  type HomeProjectRow,
} from "./homeProjects.logic";

type OpenThread = (thread: EnvironmentThreadShell) => void;
const emptyPlans: typeof HomePlans.Type = {};

const chunkBar: Record<BoardChunkState, string> = {
  done: "bg-current",
  active: "bg-current/55",
  waiting: "bg-[repeating-linear-gradient(135deg,currentColor_0_3px,transparent_3px_6px)]",
  todo: "bg-foreground/12",
};
const waitTone = {
  calm: "bg-foreground/5 text-muted-foreground",
  amber: "bg-warning-surface text-warning-foreground",
  red: "bg-destructive/12 text-destructive-foreground",
};

function useChunkLabels(): Record<BoardChunkState, string> {
  const gt = useGT();
  return { done: gt`Done`, active: gt`Active`, waiting: gt`Waiting`, todo: gt`To do` };
}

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
      <h4 className="mb-1 text-xs font-medium">{title}</h4>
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
          className="group flex items-center gap-2 border-t border-border/60 py-2 text-xs hover:bg-accent/60 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="break-all text-info-foreground group-hover:underline">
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
  now,
  selected,
  toggle,
}: {
  project: HomeProjectRow;
  now: number;
  selected: boolean;
  toggle: () => void;
}) {
  const gt = useGT();
  const chunkLabels = useChunkLabels();
  const { name, plan, stage, prs, tickets, unknownPrs } = project;
  const progress = chunkProgress(project.chunks, project.waiting, plan?.due ?? "", now);
  const { chunks, waiting } = progress;
  const complete = chunks ? progress.done === chunks.length : stage === "complete";
  const notes = progress.current.filter((chunk) => chunk.note);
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
        "flex min-w-0 cursor-pointer flex-col gap-2.5 rounded-xl border border-border/60 bg-card p-4 text-left text-xs hover:bg-accent/60 aria-expanded:bg-accent outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        complete
          ? "text-success-foreground"
          : priority === "1"
            ? "text-warning-foreground"
            : "text-info-foreground",
      )}
    >
      <span className="flex w-full flex-wrap items-center gap-2">
        {priority && (
          <Badge size="sm" variant="outline">
            {priority}
          </Badge>
        )}
        <span className="min-w-0 flex-1 text-sm font-medium wrap-anywhere text-foreground">
          {name}
        </span>
        {plan?.due && (
          <time dateTime={plan.due} className="text-2xs text-muted-foreground tabular-nums">
            {plan.due}
          </time>
        )}
      </span>
      {waiting && (
        <span
          data-wait={waiting.level}
          className={cn(
            "flex w-full flex-col gap-0.5 rounded-md px-2 py-1 text-2xs",
            waitTone[waiting.level],
          )}
        >
          <span className="flex items-start gap-1 font-medium">
            <HourglassIcon className="mt-px size-3 shrink-0" />
            <span className="wrap-anywhere">
              {gt`Waiting on ${{ on: waiting.on }} · ${{ elapsed: waiting.elapsed }}`}
            </span>
          </span>
          {waiting.level !== "calm" && (
            <span className="pl-4 wrap-anywhere">
              {waiting.switchTo
                ? gt`Nudge or switch to ${{ chunk: waiting.switchTo }}`
                : gt`Nudge it along`}
            </span>
          )}
        </span>
      )}
      {chunks ? (
        <span className="mt-auto flex w-full flex-col gap-1.5">
          <span className="flex justify-between gap-1.5 font-medium">
            <span>{gt`${{ done: progress.done }} of ${{ total: chunks.length }} done`}</span>
          </span>
          <span
            className="grid w-full gap-1"
            style={{ gridTemplateColumns: `repeat(${chunks.length}, minmax(0, 1fr))` }}
          >
            {chunks.map((chunk) => (
              <span
                key={chunk.title}
                data-chunk={chunk.state}
                className="flex min-w-0 flex-col gap-1"
              >
                <span className={cn("h-1 rounded-sm", chunkBar[chunk.state])} />
                <span
                  className={cn(
                    "flex min-w-0 text-2xs leading-tight",
                    chunk.state === "active" || chunk.state === "waiting"
                      ? "text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <span lang="en" className="line-clamp-2 min-w-0 hyphens-auto">
                    {chunk.title}
                  </span>
                  <span className="sr-only">{chunkLabels[chunk.state]}</span>
                </span>
              </span>
            ))}
          </span>
        </span>
      ) : (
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
      )}
      {notes.length > 0 ? (
        <span className="flex w-full flex-col gap-1 text-xs text-foreground">
          <span className="text-2xs text-muted-foreground">{gt`What's next`}</span>
          {notes.map((chunk) => (
            <span key={chunk.title} className="line-clamp-2 wrap-anywhere">
              <span className="font-medium">{chunk.title}</span>
              {": " + chunk.note}
            </span>
          ))}
        </span>
      ) : (
        plan?.next && <span className="text-xs wrap-anywhere text-foreground">{plan.next}</span>
      )}
      <span className="flex w-full items-end gap-1.5 text-2xs text-muted-foreground">
        <span className="min-w-0 flex-1">
          {[
            [gt`Active PRs`, prs.length],
            [gt`Linear tickets`, tickets.length],
            ...(unknownPrs.length ? [[gt`Unknown PR status`, unknownPrs.length]] : []),
          ]
            .map((part) => part.join("\u00a0"))
            .join("\u00a0· ")}
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn("mb-0.5 size-3 shrink-0 transition-transform", !selected && "-rotate-90")}
        />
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
  const chunkLabels = useChunkLabels();
  const [showThreads, setShowThreads] = useState(false);
  const { name, threads, plan, prs, tickets, unknownPrs, kept, chunks } = project;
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
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium wrap-anywhere">{name}</h3>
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
      {chunks && (
        <ol className="flex min-w-0 flex-col text-xs">
          {chunks.map((chunk) => (
            <li
              key={chunk.title}
              className="flex min-w-0 items-baseline gap-2 border-t border-border/60 py-1.5"
            >
              <span className="w-14 shrink-0 text-2xs text-muted-foreground">
                {chunkLabels[chunk.state]}
              </span>
              <span className="min-w-0 wrap-anywhere">
                <span className="font-medium">{chunk.title}</span>
                {chunk.note && <span className="text-muted-foreground">{" · " + chunk.note}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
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
        <div className="-mx-2 min-w-0 text-xs">
          <BoardFoldButton
            title={gt`Threads`}
            count={threads.length}
            expanded={showThreads}
            onClick={() => setShowThreads(!showThreads)}
          />
          {(showThreads ? threads : []).map((thread) => (
            <button
              key={boardThreadKey(thread)}
              type="button"
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left wrap-anywhere hover:bg-accent/60 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => openThread(thread)}
            >
              {thread.title}
              <ArrowUpRightIcon className="size-3.5 shrink-0" />
            </button>
          ))}
        </div>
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
  const now = Date.parse(useNowMinute() + ":00Z");
  const [selected, select] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const projects = homeProjects(links, projectNames, plans);
  const current = projects.find((project) => project.key === selected);
  return (
    <section className="@container/work flex min-w-0 flex-col gap-3">
      {focus && (
        <div className="relative mb-1 flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4">
          <LinkList
            title={focus === "prs" ? gt`Active PRs` : gt`Linear tickets`}
            links={links[focus]}
          />
          {onCloseFocus && (
            <span className="absolute top-3 right-3 flex">
              <Button size="icon-xs" variant="ghost" aria-label={gt`Close`} onClick={onCloseFocus}>
                <XIcon />
              </Button>
            </span>
          )}
          {focus === "prs" && !!links.unknownPrs.length && (
            <LinkList title={gt`Unknown PR status`} links={links.unknownPrs} />
          )}
        </div>
      )}
      <BoardSectionTitle title={gt`Projects`}>
        <span className="text-xs font-normal text-muted-foreground">{gt`By priority`}</span>
      </BoardSectionTitle>
      {!projects.length && (
        <p className="text-xs text-muted-foreground">{gt`No active projects in this view.`}</p>
      )}
      <div className="grid gap-3 @md/work:grid-cols-2 @2xl/work:grid-cols-3">
        {(showAll ? projects : projects.slice(0, 3)).map((project) => (
          <ProjectCard
            key={project.key}
            project={project}
            now={now}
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
