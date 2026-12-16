import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  ClockIcon,
  InboxIcon,
  LayersIcon,
  PinIcon,
  SlidersHorizontalIcon,
  SunIcon,
} from "lucide-react";
import { useState, useId, type ReactNode } from "react";

import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { Button } from "~/components/ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { BoardBenchmarks } from "./BoardBenchmarks";
import {
  boardItemKey,
  boardItemMatchesTags,
  type BoardTagFilter,
  type BoardView,
} from "./board.logic";
import type { BoardDesk } from "./boardData";
import { waitingOwner, workCell } from "./boardMap";
import { HomeMetrics } from "./HomeMetrics";
import { HomeProfilePicker, useHomeProfile } from "./HomeProfile";
import { HomeProjects } from "./HomeProjects";
import { homeProjectLinks } from "./homeProjects.logic";
import { readForkLauncherEdges } from "./useLaunchedLanes";
import { HomeThreads } from "./HomeThreads";
import dawn from "./home-dawn.png";
import day from "./home-day.png";
import golden from "./home-golden.png";
import dusk from "./home-dusk.png";
import night from "./home-night.png";

const Strings = Schema.Array(Schema.String);
const empty: readonly string[] = [];
const Hours = Schema.Literals([1, 24]);
const card = "min-w-0 rounded-2xl border border-border bg-card p-4 @3xl/board:p-5";

function useHidden(scope: string) {
  const [profile] = useHomeProfile();
  return useLocalStorage(
    "t3code:fork:home-hidden:" + (profile === "personal" ? "" : "work:") + scope,
    empty,
    Strings,
  );
}
export function BoardHomeCustomize({ scope }: { scope: string }) {
  const gt = useGT();
  const [profile] = useHomeProfile();
  const [hidden, save] = useHidden(scope);
  const labels = {
    decisions: gt`Needs me`,
    ...(profile === "personal" ? { benchmarks: gt`Reader benchmarks` } : {}),
    active: gt`Worker activity`,
    waiting: gt`Handoffs`,
    today: gt`Today`,
  };
  return (
    <div className="ml-auto flex items-center gap-1">
      <HomeProfilePicker compact />
      <Menu>
        <MenuTrigger render={<Button variant="ghost" size="sm" />}>
          <SlidersHorizontalIcon />
          {gt`Customize`}
        </MenuTrigger>
        <MenuPopup align="end" className="[&_[role=menuitemcheckbox]]:cursor-pointer">
          {Object.entries(labels).map(([key, label]) => (
            <MenuCheckboxItem
              key={key}
              checked={!hidden.includes(key)}
              closeOnClick={false}
              onCheckedChange={(checked) =>
                save((current) => (checked ? current.filter((k) => k !== key) : [...current, key]))
              }
            >
              {label}
            </MenuCheckboxItem>
          ))}
        </MenuPopup>
      </Menu>
    </div>
  );
}

function Welcome({
  now,
  work,
  scope,
  summary,
}: {
  now: number;
  work: boolean;
  scope: string;
  summary: string;
}) {
  const gt = useGT();
  const date = new Date(now);
  const hour = date.getHours();
  const landscape =
    hour < 5 || hour >= 20 ? night : hour < 8 ? dawn : hour < 16 ? day : hour < 18 ? golden : dusk;
  return (
    <header className="relative isolate flex min-h-32 flex-col justify-center overflow-hidden rounded-2xl bg-home-dusk px-5 py-5 text-white @3xl/board:min-h-40 @3xl/board:px-7">
      <img
        src={landscape}
        alt=""
        className={cn(
          "absolute inset-0 -z-20 size-full object-cover object-[78%_35%] [image-rendering:pixelated]",
          work && (landscape === day ? "-hue-rotate-15" : "-hue-rotate-45"),
        )}
      />
      <div
        className={cn(
          "absolute inset-0 -z-10 bg-linear-to-r to-transparent to-100% @3xl/board:to-75%",
          work
            ? "from-home-lagoon via-home-lagoon/88 via-50% @3xl/board:via-35%"
            : "from-home-dusk via-home-dusk/90 via-50% @3xl/board:via-35%",
        )}
      />
      <div className="flex max-w-[76%] flex-wrap gap-x-2 font-mono text-2xs tracking-wide text-white/80 uppercase">
        <span className={work ? "text-board-active" : "text-board-blocked"}>{scope}</span>
        {date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}
      </div>
      <h2 className="my-1 max-w-[75%] text-2xl leading-tight font-semibold tracking-tight @3xl/board:text-3xl">
        {hour < 12 ? gt`Good morning` : hour < 18 ? gt`Good afternoon` : gt`Good evening`}
      </h2>
      <p className="max-w-[70%] text-xs leading-5 text-white/85 @3xl/board:text-sm">{summary}</p>
    </header>
  );
}

interface HomeProps {
  source: string;
  /** The Board's data source as read, for files kept beside it. */
  boardSource: string | null;
  /** Where this view's metric history is kept. */
  historyScope: string;
  planScope: string;
  scope: string;
  label: string;
  tags: BoardTagFilter;
  desks: readonly BoardDesk[];
  threads: readonly EnvironmentThreadShell[];
  connectedIds: readonly EnvironmentId[];
  projectNames: ReadonlyMap<string, string>;
  ready: number;
  running: number;
  todayCount: number;
  canSample: boolean;
  open: (view: BoardView) => void;
  openItem: (key: string) => void;
  openThread: (thread: EnvironmentThreadShell) => void;
  decisions: ReactNode;
  today: ReactNode;
}
export function BoardHome(props: HomeProps) {
  const [profile] = useHomeProfile();
  return (
    <Focus
      key={JSON.stringify([props.scope, profile, props.tags])}
      {...props}
      work={profile === "work"}
    />
  );
}
function Focus(props: HomeProps & { work: boolean }) {
  const gt = useGT();
  const [hidden] = useHidden(props.scope);
  const [hours, saveHours] = useLocalStorage<1 | 24, 1 | 24>(
    "t3code:fork:home-hours:" + (props.work ? "work" : "personal"),
    1,
    Hours,
  );
  const [pin] = useLocalStorage("t3code:fork:board-pin:" + props.scope, "", Schema.String);
  const now = Date.parse(useNowMinute() + ":00Z");
  const [focus, setFocus] = useState<"prs" | "tickets">();
  const [showWaiting, setShowWaiting] = useState(false);
  const handoffsId = useId();
  const { threads, projectNames, openThread, work, desks } = props;
  const readers =
    work || hidden.includes("benchmarks")
      ? []
      : desks.filter((d) => d.slug === "eagle-eye" || d.benchmarks?.length);
  const waiting = desks.flatMap((desk) =>
    desk.rows
      .filter(
        (row) =>
          /waiting/i.test(row.section) &&
          boardItemMatchesTags(
            { domain: row.domain ?? null, labels: row.labels ?? [] },
            props.tags,
          ),
      )
      .map((row) => ({ desk, row, key: boardItemKey(desk.slug, row.id), ...waitingOwner(row) })),
  );
  const itemKeys = new Set(
    props.desks.flatMap((desk) => desk.items.map((item) => boardItemKey(desk.slug, item.id))),
  );
  const links = work ? homeProjectLinks(threads, desks, readForkLauncherEdges(threads)) : null;
  const metrics = [
    {
      name: gt`Needs me`,
      value: props.ready,
      icon: <InboxIcon />,
      onClick: () => props.open("needs-me"),
    },
    {
      name: gt`Running now`,
      value: props.running,
      icon: <ActivityIcon />,
      onClick: () => props.open("running"),
    },
    ...(links
      ? [
          {
            name: gt`Active PRs`,
            value: links.prs.length,
            icon: <PullRequestGlyph.pullRequest />,
            onClick: () => setFocus(focus === "prs" ? undefined : "prs"),
          },
          {
            name: gt`Linked Linear tickets`,
            value: links.tickets.length,
            icon: <LayersIcon />,
            onClick: () => setFocus(focus === "tickets" ? undefined : "tickets"),
          },
        ]
      : desks.length
        ? [
            {
              name: gt`Handoffs`,
              value: waiting.length,
              icon: <ClockIcon />,
              onClick: () => {
                setShowWaiting(true);
                if (showWaiting)
                  document.getElementById(handoffsId)?.scrollIntoView({ block: "nearest" });
              },
            },
            {
              name: gt`Today`,
              value: props.todayCount,
              icon: <SunIcon />,
              onClick: () => props.open("today"),
            },
          ]
        : []),
  ];
  const main = !hidden.includes("decisions");
  const handoffs = !hidden.includes("waiting") || showWaiting;
  const summary =
    props.connectedIds.length === 0
      ? gt`No connected environments.`
      : props.ready === 0
        ? gt`You’re all caught up. ${{ running: props.running }} running now.`
        : props.ready === 1
          ? gt`One item needs you · ${{ running: props.running }} running now`
          : gt`${{ waiting: props.ready }} items need you · ${{ running: props.running }} running now`;
  return (
    <div className="flex min-w-0 flex-col gap-4 pb-6">
      <Welcome now={now} scope={props.label} work={work} summary={summary} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight">{gt`At a glance`}</h2>
        <div className="flex items-center gap-1">
          {pin && itemKeys.has(pin) && (
            <Button variant="ghost" size="xs" onClick={() => props.openItem(pin)}>
              <PinIcon />
              {gt`Pinned item`}
            </Button>
          )}
          {([1, 24] as const).map((h) => (
            <Button
              key={h}
              variant={hours === h ? "secondary" : "ghost-muted"}
              size="xs"
              aria-pressed={hours === h}
              onClick={() => saveHours(h)}
            >
              {h === 1 ? gt`1h` : gt`24h`}
            </Button>
          ))}
        </div>
      </div>
      <HomeMetrics
        source={props.boardSource}
        now={now}
        hours={hours}
        ready={props.canSample}
        scope={JSON.stringify([work, props.historyScope, props.tags, metrics.length])}
        metrics={metrics}
      />
      {links && focus && (
        <HomeProjects
          scope={props.planScope}
          links={links}
          projectNames={projectNames}
          openThread={openThread}
          focus={focus}
          onCloseFocus={() => setFocus(undefined)}
        />
      )}
      <div
        className={cn(
          "grid min-w-0 items-start gap-4",
          main && readers.length > 0 && "@3xl/board:grid-cols-[1.1fr_1fr]",
        )}
      >
        {main && (
          <div className={cn(card, "[&_[data-board-row]]:px-2 [&_section>h2]:mb-1")}>
            {props.decisions}
          </div>
        )}
        {readers.length > 0 && (
          <div className="flex min-w-0 flex-col gap-4">
            {readers.map((reader) => (
              <div className={card} key={props.source + reader.slug}>
                {readers.length > 1 && (
                  <p className="mb-2 text-xs text-muted-foreground">{reader.name}</p>
                )}
                <BoardBenchmarks
                  source={props.source}
                  desk={reader.slug}
                  scores={reader.benchmarks ?? []}
                />
              </div>
            ))}
          </div>
        )}
      </div>
      {links && !focus && (
        <HomeProjects
          scope={props.planScope}
          links={links}
          projectNames={projectNames}
          openThread={openThread}
        />
      )}
      {!hidden.includes("active") && (
        <div className={card}>
          <HomeThreads
            threads={threads}
            connectedIds={props.connectedIds}
            projectNames={projectNames}
            hours={hours}
            openThread={openThread}
          />
        </div>
      )}
      {handoffs && (waiting.length > 0 || showWaiting) && (
        <details
          id={handoffsId}
          open={showWaiting}
          onToggle={(e) => {
            setShowWaiting(e.currentTarget.open);
            if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: "nearest" });
          }}
          className={card}
        >
          <summary className="cursor-pointer text-sm font-semibold">
            {gt`Handoffs`}{" "}
            <span className="ml-1 font-normal text-muted-foreground">{waiting.length}</span>
          </summary>
          {!waiting.length && (
            <p className="mt-2 text-xs text-muted-foreground">{gt`No handoffs in this view.`}</p>
          )}
          {(
            [
              ["you", gt`With you`],
              ["shared", gt`Shared with you`],
              ["others", gt`Waiting on others`],
            ] as const
          ).map(([group, label]) => {
            const entries = waiting.filter((w) => w.group === group);
            return entries.length ? (
              <section key={group} className="mt-3">
                <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
                {entries.map(({ desk, row, key, others }) => (
                  <button
                    key={key + row.cells.join()}
                    type="button"
                    disabled={!itemKeys.has(key)}
                    onClick={() => props.openItem(key)}
                    className="flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-accent"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block">{workCell(row, "what for", "what") || row.id}</span>
                      <span className="text-xs text-muted-foreground">
                        {others || desk.name} · {row.id}
                      </span>
                    </span>
                    <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                ))}
              </section>
            ) : null;
          })}
        </details>
      )}
      {!hidden.includes("today") && props.today && (
        <details className={card}>
          <summary className="cursor-pointer text-sm font-semibold">
            {gt`Today`}{" "}
            <span className="ml-1 font-normal text-muted-foreground">{props.todayCount}</span>
          </summary>
          <div className="mt-3">{props.today}</div>
        </details>
      )}
    </div>
  );
}
