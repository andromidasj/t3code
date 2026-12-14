import * as Schema from "effect/Schema";

const Rate = Schema.NullOr(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })));
const Result = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.String,
  benchmarkVersion: Schema.String,
  tier: Schema.String,
  sample: Schema.String,
  stateDigest: Schema.String,
  readings: Schema.Number,
  model: Schema.String,
  version: Schema.String,
  code: Schema.String,
  trapCatchRate: Rate,
  criticalMissRate: Rate,
  falseAlarmRate: Rate,
  falsePassRate: Rate,
  wrongSignerMissRate: Rate,
  settledRate: Rate,
});
export const Results = Schema.Array(Result);
export type ReaderScore = typeof Result.Type;
export type ReaderMetric =
  | "trapCatchRate"
  | "criticalMissRate"
  | "falseAlarmRate"
  | "falsePassRate"
  | "wrongSignerMissRate"
  | "settledRate";
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const rate = (n: unknown) => (typeof n === "number" && n >= 0 && n <= 1 ? n : null);

// Accept the benchmark's index rows and individual result files. Never store packages or trap text.
export function readerScore(row: unknown): ReaderScore | null {
  if (!record(row) || !record(row.config)) return null;
  const { id, createdAt, tier, benchmarkVersion, stateDigest, config, codeVersion } = row;
  const score = record(row.score) ? row.score : row;
  const metrics = record(score.metrics) ? score.metrics : score;
  const readings = metrics.readings;
  const short = Array.isArray(score.short) ? score.short.length : score.short;
  if (
    typeof id !== "string" ||
    !id ||
    typeof createdAt !== "string" ||
    !Number.isFinite(Date.parse(createdAt)) ||
    typeof benchmarkVersion !== "string" ||
    !benchmarkVersion ||
    typeof stateDigest !== "string" ||
    !stateDigest ||
    typeof tier !== "string" ||
    !["screen", "final", "smoke"].includes(tier) ||
    typeof config.model !== "string" ||
    typeof readings !== "number" ||
    !Number.isSafeInteger(readings) ||
    readings < 1 ||
    typeof codeVersion !== "string" ||
    short !== 0 ||
    metrics.failedReadings !== 0 ||
    rate(metrics.trapCatchRate) === null
  )
    return null;
  const variant = Array.isArray(config.options)
    ? config.options.find((o: unknown) => typeof o === "string" && o.startsWith("question-reader@"))
    : null;
  const version =
    typeof variant === "string"
      ? variant.slice("question-reader@".length).split("+")[0]
      : config.promptVersion;
  if (typeof version !== "string" || !version) return null;
  return {
    id,
    createdAt,
    tier,
    benchmarkVersion,
    stateDigest,
    readings,
    sample: typeof row.sample === "string" ? row.sample : "",
    model: config.model,
    version,
    code: codeVersion,
    trapCatchRate: rate(metrics.trapCatchRate),
    criticalMissRate: rate(metrics.criticalMissRate),
    falsePassRate: rate(metrics.falsePassRate),
    falseAlarmRate: rate(metrics.falseAlarmRate),
    wrongSignerMissRate: rate(metrics.wrongSignerMissRate),
    settledRate: rate(metrics.settledRate),
  };
}

export function readBenchmarkText(text: string) {
  const decode = (line: string): unknown => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  };
  const data = decode(text);
  const rows: unknown[] = Array.isArray(data) ? data : data ? [data] : text.split("\n").map(decode);
  return rows.map(readerScore).filter((row) => row !== null);
}

export function comparisonSets(scores: readonly ReaderScore[]) {
  const sorted = [...new Map(scores.map((row) => [row.id, row])).values()].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
  const groups = new Map<string, ReaderScore[]>();
  for (const row of sorted) {
    const key = JSON.stringify([
      row.benchmarkVersion,
      row.tier,
      row.id.split("__")[1],
      row.stateDigest,
      row.readings,
    ]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return groups;
}

export function readerTrend(rows: readonly ReaderScore[], metric: ReaderMetric) {
  const segments: { row: ReaderScore; value: number; index: number }[][] = [];
  let segment: (typeof segments)[number] = [];
  for (const [index, row] of rows.toReversed().entries()) {
    const value = row[metric];
    if (value === null) {
      segment = [];
    } else {
      if (segment.length === 0) segments.push(segment);
      segment.push({ row, value, index });
    }
  }
  const latest = rows[0]?.[metric] ?? null;
  const prior = rows[1]?.[metric] ?? null;
  return { segments, latest, delta: latest !== null && prior !== null ? latest - prior : null };
}
