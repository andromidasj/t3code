import { describe, expect, it } from "vite-plus/test";

import {
  createMetricsFileStore,
  METRIC_BUCKET,
  METRIC_SLOTS,
  METRIC_WINDOW,
  mergeSamples,
  homeScopeLabel,
  metricHistoryScope,
  metricsFileFor,
  readSlots,
  type MetricsIo,
} from "./homeMetricsFile";

const now = Date.parse("2026-12-14T18:40:00.000Z");
const sample = (minutesAgo: number, count: number) => ({
  at: now - minutesAgo * 60_000,
  counts: [count],
});

function fakeFolder() {
  const files = new Map<string, string>();
  const writes: string[] = [];
  const io: MetricsIo = {
    read: async (name) => files.get(name) ?? null,
    write: async (name, text) => {
      writes.push(name);
      files.set(name, text);
    },
  };
  return { files, writes, io };
}

describe("home metrics file", () => {
  it("keeps the latest sample per five-minute bucket within the last day", () => {
    const merged = mergeSamples(
      [
        [sample(25 * 60, 1), sample(12, 2), sample(11, 3)],
        [sample(11.5, 9), sample(1, 4)],
      ],
      now,
    );
    expect(merged.map((s) => s.counts[0])).toEqual([3, 4]);
    expect(merged.every((s) => s.at >= now - METRIC_WINDOW)).toBe(true);
    expect(Math.floor(merged[0]!.at / METRIC_BUCKET)).not.toBe(
      Math.floor(merged[1]!.at / METRIC_BUCKET),
    );
  });

  it("reads past a torn slot and never writes over the newest intact one", () => {
    const good = JSON.stringify({ saved: now, series: { home: [sample(3, 5)] } });
    const torn = good.slice(0, 20);
    expect(readSlots([good, torn], now)).toMatchObject({
      series: { home: [{ counts: [5] }] },
      next: METRIC_SLOTS[1],
    });
    expect(readSlots([torn, good], now).next).toBe(METRIC_SLOTS[0]);
    expect(readSlots([null, null], now)).toEqual({ series: {}, saved: 0, next: METRIC_SLOTS[0] });
  });

  it("brings the day back after a restart and alternates slots", async () => {
    const folder = fakeFolder();
    const before = createMetricsFileStore(folder.io, () => now);
    before.record("home", [sample(30, 1), sample(5, 2)]);
    before.record("work", [sample(5, 7)]);
    await before.flush();
    before.record("home", [sample(30, 1), sample(5, 2), sample(0, 3)]);
    await before.flush();
    expect(folder.writes).toEqual([METRIC_SLOTS[0], METRIC_SLOTS[1]]);

    // A new window (restart or app update) starts with nothing but the folder.
    const after = createMetricsFileStore(folder.io, () => now + 60_000);
    expect((await after.load("home")).map((s) => s.counts[0])).toEqual([1, 2, 3]);
    expect((await after.load("work")).map((s) => s.counts[0])).toEqual([7]);

    // A write torn mid-way leaves the previous copy readable.
    folder.files.set(METRIC_SLOTS[0], '{"saved":');
    expect((await after.load("home")).map((s) => s.counts[0])).toEqual([1, 2, 3]);
  });

  it("keeps queued samples when the folder can't be read, and writes nothing", async () => {
    const folder = fakeFolder();
    let failing = true;
    const store = createMetricsFileStore(
      {
        read: async (name) => {
          if (failing) throw new Error("offline");
          return folder.io.read(name);
        },
        write: folder.io.write,
      },
      () => now,
    );
    store.record("empty", []);
    await store.flush();
    store.record("home", [sample(0, 4)]);
    await store.flush();
    expect(folder.writes).toEqual([]);
    failing = false;
    await store.flush();
    expect(JSON.parse(folder.files.get(METRIC_SLOTS[0])!).series).toEqual({ home: [sample(0, 4)] });
  });

  it("finds the Board folder from the Board's own source, not a view key", () => {
    expect(metricsFileFor("t3-environment:env-1/Users/me/desk/.board", "")).toEqual({
      environmentId: "env-1",
      folder: "/Users/me/desk/.board",
    });
    expect(metricsFileFor("open/data.json", "project-key")).toEqual({
      projectKey: "project-key",
      relativePath: "open/data.json",
    });
    expect(metricsFileFor(JSON.stringify(["t3-environment:env-1/x", null]), "")).toBeNull();
    expect(metricsFileFor("https://board.example/data.json", "")).toBeNull();
    expect(metricsFileFor(null, "")).toBeNull();
  });

  it("keeps one history when the environment filter names the only connected environment", () => {
    const all = metricHistoryScope("src", undefined, ["env-1"], undefined);
    // The key Home used before, so the history already on this device carries over.
    expect(all).toBe(JSON.stringify([JSON.stringify(["src", null]), null]));
    expect(metricHistoryScope("src", "env-1", ["env-1"], undefined)).toBe(all);
    expect(metricHistoryScope("src", "env-1", [], undefined)).toBe(all);
    expect(metricHistoryScope("src", "env-1", ["env-1", "env-2"], undefined)).not.toBe(all);
    expect(metricHistoryScope("src", undefined, ["env-1"], undefined, undefined)).toBe(all);
    expect(metricHistoryScope("src", undefined, ["env-1"], undefined, "eye")).not.toBe(all);
    expect(metricHistoryScope("src", undefined, ["env-1"], "work")).not.toBe(all);
  });
});

describe("homeScopeLabel", () => {
  it("names the Space, then the machine it narrows to", () => {
    expect(homeScopeLabel("Eagle Eye", null, "All environments")).toBe("Eagle Eye");
    expect(homeScopeLabel("Eagle Eye", "dev", "All environments")).toBe("Eagle Eye · dev");
    expect(homeScopeLabel(null, "dev", "All environments")).toBe("dev");
    expect(homeScopeLabel(null, null, "All environments")).toBe("All environments");
  });
});
