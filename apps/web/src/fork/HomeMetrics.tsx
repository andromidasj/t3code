import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import { useGT } from "gt-react";
import { useEffect, useId, type ReactNode } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";

import { parseBoardFile } from "./boardSource";
import { useForkSettings } from "./forkSettings";
import {
  createMetricsFileStore,
  METRIC_BUCKET,
  METRIC_FLUSH,
  MetricSamples as History,
  mergeSamples,
  type MetricsFileStore,
} from "./homeMetricsFile";

const empty: History = [];
const minute = 60_000;

interface ScheduledStore {
  readonly store: MetricsFileStore;
  schedule: () => void;
}
const stores = new Map<string, ScheduledStore>();

/** The file store beside the Board's data.json, or null when the Board isn't read through T3. */
function metricsStoreFor(source: string, projectKey: string): ScheduledStore | null {
  const file = parseBoardFile(source) ?? (projectKey ? { projectKey, relativePath: source } : null);
  if (!file) return null;
  const key = JSON.stringify([projectKey, source]);
  const existing = stores.get(key);
  if (existing) return existing;
  const store = createMetricsFileStore({
    read: async (name) => (await import("./readBoardFile")).boardSiblingIo(file).read(name),
    write: async (name, text) =>
      (await import("./readBoardFile")).boardSiblingIo(file).write(name, text),
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  const entry: ScheduledStore = {
    store,
    schedule: () => {
      timer ??= setTimeout(() => {
        timer = null;
        void store.flush();
      }, METRIC_FLUSH);
    },
  };
  if (stores.size === 0 && typeof window !== "undefined") {
    const flushAll = () => {
      for (const { store: each } of stores.values()) void each.flush();
    };
    window.addEventListener("pagehide", flushAll);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushAll();
    });
  }
  stores.set(key, entry);
  return entry;
}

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
  samples: History;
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
  source,
  scope,
  metrics,
  hours,
  now,
  ready,
}: {
  /** The Board source; its folder keeps the history when the Board is read through T3. */
  source: string;
  scope: string;
  metrics: readonly HomeMetric[];
  hours: 1 | 24;
  now: number;
  ready: boolean;
}) {
  const gt = useGT();
  const { boardFileProject } = useForkSettings();
  const files = metricsStoreFor(source, boardFileProject);
  // Device storage paints at once; the file beside the Board data keeps the day across restarts,
  // app updates and other devices.
  const [samples, save] = useLocalStorage("t3code:fork:home-metrics:" + scope, empty, History);
  const counts = metrics.map((metric) => metric.value);
  const last = samples.at(-1);
  const update =
    !last ||
    Math.floor(last.at / METRIC_BUCKET) !== Math.floor(now / METRIC_BUCKET) ||
    counts.some((v, i) => last.counts[i] !== v);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Merge the saved day from the Board folder once per view; it outlives this device's storage.
  useEffect(() => {
    if (!files) return;
    let live = true;
    void files.store.load(scope).then((saved) => {
      if (!live) return;
      save((current) => {
        const merged = mergeSamples([current, saved], Date.now());
        files.store.record(scope, merged);
        return merged;
      });
      files.schedule();
    });
    return () => {
      live = false;
    };
  }, [files, scope, save]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Record the visible counts on the shared clock tick or when live data changes.
  useEffect(() => {
    if (!ready || !update) return;
    save((current) => {
      const next = mergeSamples([current, [{ at: now, counts }]], now);
      files?.store.record(scope, next);
      return next;
    });
    files?.schedule();
  }, [counts, files, now, ready, save, scope, update]);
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
          <TooltipPopup>
            {files
              ? gt`History while Home is open, saved beside the Board data · ${{ hours }}h`
              : gt`Local history while Home is open · ${{ hours }}h`}
          </TooltipPopup>
        </Tooltip>
      ))}
    </div>
  );
}
