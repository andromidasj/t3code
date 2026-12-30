import { part, plural, useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon, UploadIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { BoardHeaderMenu, BoardSectionTitle } from "./boardRows";
import {
  comparisonSets,
  readBenchmarkText,
  readerTrend,
  Results,
  type ReaderMetric,
  type ReaderScore,
} from "./readerScores";

const empty: readonly ReaderScore[] = [];
const snapshot = readBenchmarkText(import.meta.env.VITE_BOARD_BENCHMARKS ?? "");
const percentFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const pointFormat = new Intl.NumberFormat(undefined, {
  signDisplay: "exceptZero",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

interface Metric {
  key: ReaderMetric;
  label: string;
  higherIsBetter: boolean;
}

const trendColors = [
  "text-info-foreground",
  "text-success-foreground",
  "text-destructive-foreground",
];

function Direction({ higherIsBetter }: { higherIsBetter: boolean }) {
  const gt = useGT();
  return (
    <>
      <span aria-hidden="true" className="text-muted-foreground">
        {higherIsBetter ? "↑" : "↓"}
      </span>
      <span className="sr-only">{higherIsBetter ? gt`Higher is better` : gt`Lower is better`}</span>
    </>
  );
}

function Sparkline({
  count,
  segments,
  color,
}: {
  count: number;
  segments: ReturnType<typeof readerTrend>["segments"];
  color: string;
}) {
  const gradient = useId();
  let min = 1;
  let max = 0;
  for (const segment of segments) {
    for (const { value } of segment) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  if (!segments.length) return null;
  if (count === 1) {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 176 10"
        preserveAspectRatio="none"
        className={cn("h-2.5 w-full rounded-sm", color)}
      >
        <rect width="176" height="10" fill="currentColor" opacity=".13" />
        <rect width={176 * min} height="10" fill="currentColor" />
        {[44, 88, 132].map((x) => (
          <path key={x} d={`M${x} 0v10`} className="stroke-card" />
        ))}
      </svg>
    );
  }

  const span = Math.max(max - min, 0.12);
  const floor = Math.min(Math.max((min + max - span) / 2, 0), 1 - span);
  const baseline = 43;
  const plot = segments.map((segment) =>
    segment.map((point) => ({
      ...point,
      x: 5 + (point.index * 166) / (count - 1),
      y: 36 - ((point.value - floor) / span) * 29,
    })),
  );

  return (
    <span aria-hidden className={cn("relative block h-11 w-full", color)}>
      <svg className="size-full" viewBox="0 0 176 44" preserveAspectRatio="none">
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="currentColor" stopOpacity="0.25" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {plot
          .filter((segment) => segment.length > 1)
          .map((segment) => {
            const first = segment[0]!;
            const last = segment.at(-1)!;
            const line = segment.map(({ x, y }) => `${x},${y}`).join(" ");
            return (
              <g key={first.row.id}>
                <polygon
                  fill={`url(#${gradient})`}
                  points={`${first.x},${baseline} ${line} ${last.x},${baseline}`}
                />
                <polyline
                  fill="none"
                  points={line}
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
      </svg>
      {/* Outside the chart, which stretches to its box and would squash the dots. */}
      {plot.flatMap((segment) =>
        segment.map(({ row, value, index, x, y }) => (
          <SharedTooltipTrigger
            key={row.id}
            label={`${dateFormat.format(new Date(row.createdAt))} · ${row.version} · ${percentFormat.format(value)}`}
            render={
              <span
                className={cn(
                  "absolute -translate-1/2 rounded-full bg-current",
                  index === count - 1 || segment.length === 1 ? "size-1.5" : "size-1 opacity-70",
                )}
                style={{ left: `${(100 * x) / 176}%`, top: `${(100 * y) / 44}%` }}
              />
            }
          />
        )),
      )}
    </span>
  );
}

function MetricTrend({
  metric,
  rows,
  color,
}: {
  metric: Metric;
  rows: readonly ReaderScore[];
  color: string;
}) {
  const gt = useGT();
  const { segments, latest, delta } = readerTrend(rows, metric.key);
  const change = delta === null ? null : pointFormat.format(delta * 100);
  return (
    <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-center gap-2 px-3 py-2">
      <div className="min-w-0">
        <h3 className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <span
            aria-hidden="true"
            className={cn("size-1.5 shrink-0 rounded-full bg-current", color)}
          />
          <span>{metric.label}</span>
          <Direction higherIsBetter={metric.higherIsBetter} />
        </h3>
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 tabular-nums">
          <span className="text-base leading-tight font-semibold text-foreground">
            {latest === null ? (
              <>
                <span aria-hidden="true">–</span>
                <span className="sr-only">{gt`Unavailable`}</span>
              </>
            ) : (
              percentFormat.format(latest)
            )}
          </span>
          {delta !== null && change !== null && (
            <span
              className={cn(
                "text-xs font-medium",
                Math.abs(delta) < 0.0005
                  ? "text-muted-foreground"
                  : delta > 0 === metric.higherIsBetter
                    ? "text-success-foreground"
                    : "text-destructive-foreground",
              )}
            >
              <span aria-hidden="true">{gt`${{ points: change }} pp`}</span>
              <span className="sr-only">{gt`${{ points: change }} percentage points from the previous run`}</span>
            </span>
          )}
        </div>
      </div>
      <Sparkline count={rows.length} segments={segments} color={color} />
    </div>
  );
}

function BenchmarkHistory({
  rows,
  fields,
  saved,
  remove,
}: {
  rows: readonly ReaderScore[];
  fields: readonly Metric[];
  saved: readonly ReaderScore[];
  remove: (id: string) => void;
}) {
  const gt = useGT();
  const count = rows.length;
  return (
    <details className="group/history min-w-0">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ChevronDownIcon
          aria-hidden
          className="size-3 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open/history:rotate-0"
        />
        {count === 1 ? gt`View run details` : gt`Compare all ${{ count }} runs`}
      </summary>
      <div
        role="region"
        aria-label={gt`Benchmark result history`}
        tabIndex={0}
        className="mt-2 max-h-72 overflow-auto rounded-lg border border-border text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <table className="w-full border-separate border-spacing-0">
          <thead className="sticky top-0 z-20 bg-card text-foreground">
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-10 min-w-32 border-b border-border bg-card px-3 py-2 text-left font-medium"
              >{gt`Run`}</th>
              {fields.map((field) => (
                <th
                  key={field.key}
                  scope="col"
                  className="border-b border-border px-3 py-2 text-right font-medium whitespace-nowrap"
                >
                  {field.label} <Direction higherIsBetter={field.higherIsBetter} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id} className="[&:last-child>*]:border-b-0">
                <th
                  scope="row"
                  className="sticky left-0 z-10 max-w-44 border-r border-b border-border bg-card px-3 py-2 text-left align-top font-normal"
                >
                  <details className="group/run">
                    <summary className="flex cursor-pointer list-none items-start gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                      <ChevronDownIcon
                        aria-hidden
                        className="mt-0.5 size-3 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open/run:rotate-0"
                      />
                      <span className="min-w-0">
                        <span className="block font-medium break-words">{row.version}</span>
                        <time className="block text-muted-foreground" dateTime={row.createdAt}>
                          {dateFormat.format(new Date(row.createdAt))}
                        </time>
                        {index === 0 && <span className="sr-only">{gt`Latest`}</span>}
                      </span>
                    </summary>
                    <dl className="mt-2 space-y-2 text-muted-foreground">
                      {[
                        [gt`Run time`, new Date(row.createdAt).toLocaleString()],
                        [gt`Benchmark version`, row.benchmarkVersion],
                        [gt`Model`, row.model],
                        [gt`Code version`, row.code],
                        [gt`State digest`, row.stateDigest],
                      ].map(([label, value]) => (
                        <div key={label} className="min-w-0">
                          <dt className="font-medium text-foreground">{label}</dt>
                          <dd className="break-all">{value}</dd>
                        </div>
                      ))}
                    </dl>
                    {saved.some((entry) => entry.id === row.id) && (
                      <Button
                        data-acts
                        size="xs"
                        variant="ghost"
                        onClick={() => remove(row.id)}
                      >{gt`Remove`}</Button>
                    )}
                  </details>
                </th>
                {fields.map(({ key }) => (
                  <td
                    key={key}
                    className="border-b border-border px-3 py-2 text-right align-top text-foreground tabular-nums"
                  >
                    {row[key] === null ? (
                      <>
                        <span aria-hidden="true">–</span>
                        <span className="sr-only">{gt`Unavailable`}</span>
                      </>
                    ) : (
                      percentFormat.format(row[key])
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function BoardBenchmarks({
  source,
  desk,
  scores = empty,
}: {
  source: string;
  desk: string;
  scores?: readonly ReaderScore[] | undefined;
}) {
  const gt = useGT();
  const [saved, save] = useLocalStorage(
    "t3code:fork:reader-results:" + source + desk,
    empty,
    Results,
  );
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState(false);
  const [group, setGroup] = useState("");
  const groups = comparisonSets([...(desk === "eagle-eye" ? snapshot : []), ...saved, ...scores]);
  const active = groups.has(group) ? group : (groups.keys().next().value ?? "");
  const rows = groups.get(active) ?? [];
  const latest = rows[0];
  const earliest = rows.at(-1);
  const fields: readonly Metric[] = [
    { key: "trapCatchRate", label: gt`Trap catch`, higherIsBetter: true },
    { key: "criticalMissRate", label: gt`Critical misses`, higherIsBetter: false },
    { key: "falseAlarmRate", label: gt`False alarms`, higherIsBetter: false },
    { key: "wrongSignerMissRate", label: gt`Wrong signer misses`, higherIsBetter: false },
    { key: "falsePassRate", label: gt`Wrong passes`, higherIsBetter: false },
    { key: "settledRate", label: gt`No review needed`, higherIsBetter: true },
  ];
  const tiers = new Map([
    ["screen", gt`Screening`],
    ["smoke", gt`Quick check`],
    ["final", gt`Final review`],
  ]);
  const labelTotals = new Map<string, number>();
  const setOptions = Array.from(groups).flatMap(([value, runs]) => {
    const run = runs[0];
    if (!run) return [];
    const count = run.readings;
    const readings = gt`${plural({ count }, { one: part`${{ count }} reading`, other: part`${{ count }} readings` })}`;
    const sample = run.sample.trim();
    const readable = /[\\/]|\.jsonl?$|[a-f\d]{10,}|__|^.{60}/i.test(sample)
      ? ""
      : sample.replace(/[_-]+/g, " ");
    const label = [tiers.get(run.tier) ?? run.tier, readings, readable].filter(Boolean).join(" · ");
    labelTotals.set(label, (labelTotals.get(label) ?? 0) + 1);
    const runCount = runs.length === 1 ? gt`1 run` : gt`${{ count: runs.length }} runs`;
    return [{ value, label, runCount, runs, date: dateFormat.format(new Date(run.createdAt)) }];
  });
  const labelPositions = new Map<string, number>();
  const options = setOptions.map(({ value, label, date, runCount }) => {
    if ((labelTotals.get(label) ?? 0) < 2) return { value, label, detail: runCount };
    const number = (labelPositions.get(label) ?? 0) + 1;
    labelPositions.set(label, number);
    return {
      value,
      label: `${label} · ${gt`Set ${{ number }}`}`,
      detail: [date, runCount].join(" · "),
    };
  });
  const earlier =
    rows.length === 1 && latest
      ? setOptions.find(
          ({ runs }) =>
            runs.length > 1 &&
            runs[0]?.tier === latest.tier &&
            Date.parse(runs[0].createdAt) < Date.parse(latest.createdAt),
        )
      : undefined;
  const activeLabel = options.find(({ value }) => value === active)?.label;
  const add = async (files: File[]) => {
    try {
      const incoming = (
        await Promise.all(files.map(async (file) => readBenchmarkText(await file.text())))
      ).flat();
      setError(!incoming.length);
      if (incoming.length) {
        save((current) => [
          ...new Map([...current, ...incoming].map((row) => [row.id, row])).values(),
        ]);
        setGroup("");
      }
    } catch {
      setError(true);
    }
  };

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <BoardSectionTitle title={gt`Reader benchmarks`} />
        </div>
        <input
          type="file"
          multiple
          accept=".json,.jsonl"
          hidden
          ref={input}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) void add(files);
          }}
        />
        <Button size="xs" variant="ghost" onClick={() => input.current?.click()}>
          <UploadIcon />
          {gt`Import results`}
        </Button>
      </div>
      {error && (
        <p
          role="alert"
          className="text-xs text-warning-foreground"
        >{gt`No complete accuracy runs found.`}</p>
      )}
      {!latest || !earliest ? (
        <p className="text-sm text-muted-foreground">{gt`Choose a benchmark result or index.jsonl from this device.`}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
            {options.length > 1 ? (
              <div className="min-w-0 max-w-full [&_button]:max-w-full">
                <BoardHeaderMenu
                  compact
                  label={gt`Test set`}
                  value={active}
                  onChange={setGroup}
                  options={options}
                />
              </div>
            ) : (
              <p className="min-w-0 text-xs font-medium break-words text-foreground">
                {activeLabel}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {dateFormat.formatRange(new Date(earliest.createdAt), new Date(latest.createdAt))}
              {" · "}
              {rows.length === 1 ? gt`1 run` : gt`${{ count: rows.length }} runs`}
            </p>
          </div>
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border/60">
            {fields.slice(0, 3).map((metric, index) => (
              <MetricTrend
                key={metric.key}
                metric={metric}
                rows={rows}
                color={trendColors[index]!}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
            <div className="min-w-0 flex-1 basis-full">
              <p className="mb-2 text-xs text-muted-foreground">
                {rows.length > 1
                  ? gt`pp vs previous run`
                  : gt`One run on this set. Bars show rates from 0 to 100%.`}
              </p>
              {earlier && (
                <button
                  type="button"
                  className="mb-3 flex w-full min-w-0 flex-col gap-2 rounded-lg border border-border px-3 py-2 text-left text-xs hover:bg-accent/60 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => setGroup(earlier.value)}
                >
                  <span className="flex w-full items-center justify-between gap-2 font-medium">
                    <span>
                      {gt`Earlier trend`} · {earlier.label} · {earlier.runCount}
                    </span>
                    <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  </span>
                  <span className="grid w-full grid-cols-3 gap-4">
                    {fields.slice(0, 3).map((metric, index) => {
                      const trend = readerTrend(earlier.runs, metric.key);
                      return (
                        <span
                          key={metric.key}
                          className="flex min-w-0 flex-col justify-between gap-1 text-2xs text-muted-foreground"
                        >
                          <span>{metric.label}</span>
                          {trend.segments.length ? (
                            <Sparkline
                              count={earlier.runs.length}
                              segments={trend.segments}
                              color={trendColors[index]!}
                            />
                          ) : (
                            gt`Unavailable`
                          )}
                        </span>
                      );
                    })}
                  </span>
                </button>
              )}
              <BenchmarkHistory
                key={active}
                rows={rows}
                fields={fields}
                saved={saved}
                remove={(id) => save((current) => current.filter((entry) => entry.id !== id))}
              />
            </div>
          </div>
        </>
      )}
    </section>
  );
}
