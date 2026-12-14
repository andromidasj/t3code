import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useId, type ReactNode } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";

const History = Schema.Array(
  Schema.Struct({ at: Schema.Number, counts: Schema.Array(Schema.Number) }),
);
const empty: typeof History.Type = [];
const minute = 60_000;
const day = 1440 * minute;
const bucket = 5 * minute;

export interface HomeMetric {
  name: string;
  value: number;
  icon: ReactNode;
  onClick: () => void;
}

function Sparkline({
  samples,
  now,
  hours,
  index,
}: {
  samples: typeof History.Type;
  now: number;
  hours: 1 | 24;
  index: number;
}) {
  const id = useId();
  const width = hours * 60 * minute;
  const from = now - width;
  // Counts change in steps and samples only exist while Home is open, so each value holds
  // until the next sample, and the last one before the window carries in from the left edge.
  const carried = samples.filter((s) => s.at < from).at(-1);
  const steps = [
    ...(carried ? [{ at: from, counts: carried.counts }] : []),
    ...samples.filter((s) => s.at >= from && s.at <= now),
  ];
  const values = steps.map((s) => s.counts[index] ?? 0);
  const min = Math.min(...values),
    max = Math.max(...values);
  const xOf = (at: number) => 98 - (96 * (now - at)) / width;
  const yOf = (value: number) => (max === min ? 16 : 28 - (24 * (value - min)) / (max - min));
  const first = steps[0];
  const path = first
    ? `M${xOf(first.at)} ${yOf(values[0] ?? 0)}` +
      steps
        .slice(1)
        .map((s, i) => ` H${xOf(s.at)} V${yOf(values[i + 1] ?? 0)}`)
        .join("") +
      " H98"
    : "";
  const fill = first ? `${path} V32 H${xOf(first.at)} Z` : "";
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 102 32"
      preserveAspectRatio="none"
      className="h-8 w-full overflow-visible"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".28" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M2 29H98" fill="none" stroke="currentColor" strokeDasharray="2 4" opacity=".24" />
      <path d={fill} fill={`url(#${id})`} />
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
      />
      {first ? <circle cx={98} cy={yOf(values.at(-1) ?? 0)} r={2.4} fill="currentColor" /> : null}
    </svg>
  );
}

const tones = [
  "text-warning-foreground dark:text-board-decision",
  "text-info-foreground dark:text-board-blocked",
  "text-info-foreground dark:text-board-later",
  "text-success-foreground dark:text-board-active",
];
export function HomeMetrics({
  scope,
  metrics,
  hours,
  now,
  ready,
}: {
  scope: string;
  metrics: readonly HomeMetric[];
  hours: 1 | 24;
  now: number;
  ready: boolean;
}) {
  const gt = useGT();
  const [samples, save] = useLocalStorage("t3code:fork:home-metrics:" + scope, empty, History);
  const counts = metrics.map((metric) => metric.value);
  const last = samples.at(-1);
  const update =
    !last ||
    Math.floor(last.at / bucket) !== Math.floor(now / bucket) ||
    counts.some((v, i) => last.counts[i] !== v);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Record the visible counts in device storage on the shared clock tick or when live data changes.
  useEffect(() => {
    if (!ready || !update) return;
    save((current) => [
      ...current.filter(
        (s) => s.at >= now - day && Math.floor(s.at / bucket) < Math.floor(now / bucket),
      ),
      { at: now, counts },
    ]);
  }, [counts, now, ready, save, update]);
  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-2 gap-3",
        metrics.length > 2 && "@2xl/board:grid-cols-4",
      )}
    >
      {metrics.map(({ name, value, icon, onClick }, i) => (
        <Tooltip key={name}>
          <TooltipTrigger
            render={<button type="button" />}
            onClick={onClick}
            className={cn(
              "group flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card bg-linear-to-br from-current/6 to-transparent px-3 py-3 text-left hover:border-current/50 @3xl/board:px-4 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              tones[i],
            )}
          >
            <span className="flex items-center gap-2 [&_svg]:size-4">
              <span>{icon}</span>
              <span className="text-xs font-medium text-foreground/85 group-hover:text-foreground">
                {name}
              </span>
            </span>
            <span className="flex w-full items-end justify-between gap-2">
              <strong className="text-3xl leading-tight font-semibold tracking-tight text-foreground tabular-nums">
                {value}
              </strong>
              <span className="w-1/2 max-w-40">
                <Sparkline samples={samples} index={i} hours={hours} now={now} />
              </span>
            </span>
          </TooltipTrigger>
          <TooltipPopup>{gt`Local history while Home is open · ${{ hours }}h`}</TooltipPopup>
        </Tooltip>
      ))}
    </div>
  );
}
