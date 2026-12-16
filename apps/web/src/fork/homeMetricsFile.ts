import * as Schema from "effect/Schema";

import { BOARD_DISCOVERING } from "./boardDiscovery";
import { parseBoardFile } from "./boardSource";

const minute = 60_000;
/** One sample per bucket: counts move in steps, and 288 a day keeps the file small. */
export const METRIC_BUCKET = 5 * minute;
export const METRIC_WINDOW = 1440 * minute;
/** Changes reach the file at most this often, and when the window hides or closes. */
export const METRIC_FLUSH = minute;
/**
 * The server writes a file in place, with no rename. Two slots stand in for temp + rename: each
 * write goes to the slot that doesn't hold the newest intact copy, so a torn write loses nothing.
 */
export const METRIC_SLOTS = ["home-metrics-a.json", "home-metrics-b.json"] as const;

/**
 * The key a view's history is kept under. An environment filter that leaves out no connected
 * environment counts the same threads as no filter, so it shares that history.
 */
export function metricHistoryScope(
  sourceKey: unknown,
  environmentId: string | undefined,
  connectedIds: readonly string[],
  desk: string | undefined,
  space?: string,
) {
  const narrows = environmentId !== undefined && connectedIds.some((id) => id !== environmentId);
  const base = [JSON.stringify([sourceKey, narrows ? environmentId : undefined]), desk];
  // Unscoped history keeps its key from before Spaces narrowed Home.
  return JSON.stringify(space === undefined ? base : [...base, space]);
}

/** Home's scope line: the Space, then the machine it narrows to; else the machine or "all". */
export function homeScopeLabel(space: string | null, environment: string | null, all: string) {
  if (space === null) return environment ?? all;
  return environment === null ? space : `${space} · ${environment}`;
}

/** The Board file the history lives beside, or null when the Board isn't read through T3. */
export function metricsFileFor(source: string | null, projectKey: string) {
  if (source === null || source === BOARD_DISCOVERING) return null;
  const file = parseBoardFile(source);
  if (file) return file;
  return projectKey ? { projectKey, relativePath: source } : null;
}

export const MetricSamples = Schema.Array(
  Schema.Struct({ at: Schema.Number, counts: Schema.Array(Schema.Number) }),
);
export type MetricSamples = typeof MetricSamples.Type;

const MetricsFile = Schema.Struct({
  saved: Schema.Number,
  series: Schema.Record(Schema.String, MetricSamples),
});
type MetricsFile = typeof MetricsFile.Type;
const decodeFile = Schema.decodeUnknownSync(Schema.fromJsonString(MetricsFile));

/** The latest sample in each bucket of the last 24 hours, oldest first. */
export function mergeSamples(lists: readonly MetricSamples[], now: number): MetricSamples {
  const buckets = new Map<number, MetricSamples[number]>();
  for (const list of lists) {
    for (const sample of list) {
      if (sample.at < now - METRIC_WINDOW || sample.at > now + METRIC_BUCKET) continue;
      const bucket = Math.floor(sample.at / METRIC_BUCKET);
      const kept = buckets.get(bucket);
      if (!kept || sample.at >= kept.at) buckets.set(bucket, sample);
    }
  }
  return [...buckets.values()].toSorted((a, b) => a.at - b.at);
}

function parseSlot(text: string | null): MetricsFile | null {
  if (text === null) return null;
  try {
    return decodeFile(text);
  } catch {
    return null;
  }
}

/** Every intact slot's series merged, and the slot the next write goes to. */
export function readSlots(texts: readonly (string | null)[], now: number) {
  const files = texts.map(parseSlot);
  let newest = -1;
  for (const [i, file] of files.entries()) {
    if (file && (newest < 0 || file.saved > files[newest]!.saved)) newest = i;
  }
  const series: Record<string, MetricSamples> = {};
  for (const file of files) {
    for (const [scope, samples] of Object.entries(file?.series ?? {})) {
      series[scope] = mergeSamples([series[scope] ?? [], samples], now);
    }
  }
  return {
    series,
    saved: newest < 0 ? 0 : files[newest]!.saved,
    next: newest === 0 ? METRIC_SLOTS[1] : METRIC_SLOTS[0],
  };
}

export interface MetricsIo {
  /** The file's text, or null when it doesn't exist. Throws when it can't be read. */
  readonly read: (name: string) => Promise<string | null>;
  readonly write: (name: string, text: string) => Promise<void>;
}

export interface MetricsFileStore {
  readonly load: (scope: string) => Promise<MetricSamples>;
  /** Queues a scope's samples for the next write. */
  readonly record: (scope: string, samples: MetricSamples) => void;
  readonly flush: () => Promise<void>;
}

export function createMetricsFileStore(io: MetricsIo, clock = () => Date.now()): MetricsFileStore {
  const pending = new Map<string, MetricSamples>();
  let queue = Promise.resolve();
  const readAll = async () =>
    readSlots(await Promise.all(METRIC_SLOTS.map((name) => io.read(name))), clock());
  return {
    load: async (scope) => {
      try {
        return (await readAll()).series[scope] ?? [];
      } catch {
        return [];
      }
    },
    record: (scope, samples) => {
      if (samples.length > 0) pending.set(scope, samples);
    },
    flush: () => {
      queue = queue.then(async () => {
        if (pending.size === 0) return;
        const batch = new Map(pending);
        pending.clear();
        try {
          // A slot that can't be read might be the newest copy, so nothing is written over it.
          const { series, saved, next } = await readAll();
          const now = clock();
          const out: Record<string, MetricSamples> = {};
          for (const [scope, samples] of Object.entries(series)) {
            const kept = mergeSamples([samples], now);
            if (kept.length) out[scope] = kept;
          }
          for (const [scope, samples] of batch) {
            out[scope] = mergeSamples([out[scope] ?? [], samples], now);
          }
          const file: MetricsFile = { saved: Math.max(now, saved + 1), series: out };
          await io.write(next, JSON.stringify(file));
        } catch {
          for (const [scope, samples] of batch)
            if (!pending.has(scope)) pending.set(scope, samples);
        }
      });
      return queue;
    },
  };
}
