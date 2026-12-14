import { expect, it } from "vite-plus/test";

import { readerTrend, type ReaderScore } from "./readerScores";

function run(id: string, date: string, criticalMissRate: number | null): ReaderScore {
  return {
    id,
    createdAt: date,
    benchmarkVersion: "v1",
    tier: "screen",
    sample: "",
    stateDigest: "state-a",
    readings: 189,
    model: "dev",
    version: id,
    code: "test",
    trapCatchRate: 0.75,
    criticalMissRate,
    falseAlarmRate: null,
    falsePassRate: null,
    wrongSignerMissRate: null,
    settledRate: null,
  };
}

it("leaves a gap for a missing measurement and keeps a measured zero", () => {
  const latest = run("latest", "2026-12-12T12:00:00Z", 0);
  const missing = run("missing", "2026-12-10T12:00:00Z", null);
  const middle = run("middle", "2026-12-09T12:00:00Z", 0.25);
  const first = run("first", "2026-12-05T12:00:00Z", 0.5);
  expect(readerTrend([latest, missing, middle, first], "criticalMissRate")).toEqual({
    latest: 0,
    delta: null,
    segments: [
      [
        { row: first, value: 0.5, index: 0 },
        { row: middle, value: 0.25, index: 1 },
      ],
      [{ row: latest, value: 0, index: 3 }],
    ],
  });
});

it("compares adjacent runs and gives a lone run one point without a delta", () => {
  const latest = run("latest", "2026-12-12T12:00:00Z", 0.25);
  const prior = run("prior", "2026-12-11T12:00:00Z", 0.5);

  expect(readerTrend([latest, prior], "criticalMissRate").delta).toBe(-0.25);
  expect(readerTrend([latest], "criticalMissRate")).toEqual({
    latest: 0.25,
    delta: null,
    segments: [[{ row: latest, value: 0.25, index: 0 }]],
  });
});
