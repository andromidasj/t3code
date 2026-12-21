import { describe, expect, it } from "vite-plus/test";

import { parseBoardPayload, type BoardData } from "./boardData";
import {
  inboxEndedRuns,
  inboxRuns,
  noteSeenRuns,
  runStepEvents,
  runStepRows,
  summaryItems,
  type SeenRuns,
} from "./inboxRuns.logic";

const run = (id: string, extra: object = {}) => ({
  id,
  title: `Job ${id}`,
  state: "running",
  status: "running",
  thread: `t3-thread://v2/env/${id}`,
  ...extra,
});
const board = (runs: object[] | undefined, environmentId = "env"): BoardData => {
  const data = parseBoardPayload({
    desks: [{ slug: "studio", name: "Studio", ...(runs === undefined ? {} : { runs }) }],
  })!;
  return { ...data, desks: data.desks.map((desk) => ({ ...desk, environmentId })) };
};
const read = (data: BoardData, failed: string[] = []) => ({ data, failed, unanswered: [] });

describe("Running's runs", () => {
  it("orders stalled, slow, offline, then running, each by start", () => {
    const entries = inboxRuns(
      board([
        run("a", { startedAt: "2026-12-21T10:00:00Z" }),
        run("b", { state: "offline" }),
        run("c", { state: "stalled" }),
        run("d", { state: "sleeping", startedAt: "2026-12-21T09:00:00Z" }),
        run("e", { state: "slow" }),
      ]).desks,
    );
    expect(entries.map((entry) => entry.key)).toEqual([
      "studio/c",
      "studio/e",
      "studio/b",
      "studio/d",
      "studio/a",
    ]);
    // An unknown state reads as running.
    expect(entries[3]!.run.state).toBe("running");
  });

  it("folds done steps of past rounds into one row, and leaves unnumbered steps alone", () => {
    const step = (name: string, status: string, summary: string | null = null) => ({
      name,
      status,
      summary,
    });
    const rows = runStepRows({
      steps: [
        step("Implement", "done", "Built it"),
        step("Review 1", "done", "4 findings"),
        step("Fixes 1", "done", "Fixed 4"),
        step("Review 2", "done", "1 finding"),
        step("Fixes 2", "done", "Fixed 1"),
        step("Review 3", "running"),
        step("Push", "pending"),
      ].map((entry) => ({ ...entry, startedAt: null, endedAt: null })) as never,
    });
    expect(
      rows.map((row) =>
        row.kind === "rounds"
          ? `rounds ${row.from}-${row.to} (${row.steps.length})`
          : row.step.name,
      ),
    ).toEqual(["Implement", "rounds 1-2 (4)", "Review 3", "Push"]);
    // One round so far: nothing to fold.
    expect(
      runStepRows({
        steps: [
          { name: "Review 1", status: "running", startedAt: null, endedAt: null, summary: null },
        ],
      }).map((row) => row.kind),
    ).toEqual(["step"]);
  });

  it("lists a step's own events, or all of them when the job doesn't tag steps", () => {
    const events = [
      { at: "2026-12-21T10:00:00Z", text: "one", step: "Fetch" },
      { at: "2026-12-21T10:01:00Z", text: "two", step: "Compile" },
    ];
    expect(runStepEvents({ events }, { name: "Compile" }).map((event) => event.text)).toEqual([
      "two",
    ]);
    const untagged = events.map((event) => ({ ...event, step: null }));
    expect(runStepEvents({ events: untagged }, { name: "Compile" })).toHaveLength(2);
  });

  it("reads a summary that lists things as items, and prose as prose", () => {
    expect(summaryItems("- one\n- two\n- three")).toEqual(["one", "two", "three"]);
    expect(summaryItems("one; two; three")).toEqual(["one", "two", "three"]);
    expect(summaryItems("Fixed the build")).toBeNull();
  });
});

describe("ended runs", () => {
  const now = Date.parse("2026-12-21T19:00:00.000Z");
  const later = now + 60_000;

  it("ends a run that leaves a fully read feed, keeps its final status, and brings it back", () => {
    const seen = noteSeenRuns({}, read(board([run("a"), run("b", { status: "done" })])), now);
    expect(Object.keys(seen.studio!)).toEqual(["a", "b"]);
    const gone = noteSeenRuns(seen, read(board([])), later);
    const ended = inboxEndedRuns(gone, board([]).desks, later);
    expect(ended.map((entry) => [entry.key, entry.status])).toEqual([
      ["run:studio/a", "ended"],
      ["run:studio/b", "done"],
    ]);
    expect(ended[0]).toMatchObject({
      title: "Job a",
      at: new Date(later).toISOString(),
      thread: { environmentId: "env", threadId: "a" },
    });
    // Back in the feed: Running has it again.
    const back = noteSeenRuns(gone, read(board([run("a")])), later + 60_000);
    expect(inboxEndedRuns(back, board([run("a")]).desks, later).map((entry) => entry.key)).toEqual([
      "run:studio/b",
    ]);
    // A week later it is gone from Recently closed and from storage.
    const week = later + 7 * 24 * 3_600_000 + 1;
    expect(inboxEndedRuns(gone, board([]).desks, week)).toEqual([]);
    expect(noteSeenRuns(gone, read(board([])), week)).toEqual({});
  });

  it("proves nothing from a failed read or a Board without a feed, and changes nothing twice", () => {
    const seen: SeenRuns = noteSeenRuns({}, read(board([run("a")])), now);
    expect(noteSeenRuns(seen, read(board([]), ["env"]), later)).toBe(seen);
    expect(noteSeenRuns(seen, read(board(undefined)), later)).toBe(seen);
    expect(noteSeenRuns(seen, read(board([run("a")])), later)).toBe(seen);
  });
});
