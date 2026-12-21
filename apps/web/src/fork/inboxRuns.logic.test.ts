import { describe, expect, it } from "vite-plus/test";

import { parseBoardPayload, type BoardData } from "./boardData";
import { mergeBoards, type LoadedBoard } from "./boardDiscovery";
import {
  boardRunState,
  inboxEndedRuns,
  inboxRuns,
  noteSeenRuns,
  runStepEvents,
  runStepRows,
  summaryItems,
  type RunBoard,
} from "./inboxRuns.logic";

const run = (id: string, extra: object = {}) => ({
  id,
  title: `Job ${id}`,
  state: "running",
  status: "running",
  thread: `t3-thread://v2/env/${id}`,
  ...extra,
});
const SOURCE = "t3-environment:env/boards/studio";
/** A run's key on the Board at `source`. */
const key = (id: string, source = SOURCE) => `${source}|studio/${id}`;
type Status = RunBoard["boards"][number];
const status = (source: string, error: string | null = null, readAt = 1): Status => ({
  source,
  environmentId: "env",
  environmentLabel: "env",
  legacy: false,
  error,
  readAt,
});
/** One Board's Studio desk as loaded from `source`, with `errors` board.py reported on it. */
const loaded = (
  runs: object[] | undefined,
  { source = SOURCE, name = "Studio", errors = [] as string[] } = {},
): LoadedBoard => ({
  source,
  environmentId: "env",
  environmentLabel: "env",
  data: parseBoardPayload({
    desks: [{ slug: "studio", name, errors, ...(runs === undefined ? {} : { runs }) }],
  })!,
});
const board = (...args: Parameters<typeof loaded>): BoardData =>
  mergeBoards([loaded(...args)], "env")!;
const read = (data: BoardData, boards: Status[] = [status(SOURCE)]): RunBoard => ({
  data,
  boards,
  unasked: [],
});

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
      key("c"),
      key("e"),
      key("b"),
      key("d"),
      key("a"),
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
    expect(Object.keys(seen[`${SOURCE}|studio`]!.runs)).toEqual(["a", "b"]);
    const gone = noteSeenRuns(seen, read(board([])), later);
    const ended = inboxEndedRuns(gone, board([]).desks, later);
    expect(ended.map((entry) => [entry.key, entry.status])).toEqual([
      [`run:${key("a")}`, "ended"],
      [`run:${key("b")}`, "done"],
    ]);
    expect(ended[0]).toMatchObject({
      title: "Job a",
      at: new Date(later).toISOString(),
      thread: { environmentId: "env", threadId: "a" },
    });
    // Back in the feed: Running has it again.
    const back = noteSeenRuns(gone, read(board([run("a")])), later + 60_000);
    expect(inboxEndedRuns(back, board([run("a")]).desks, later).map((entry) => entry.key)).toEqual([
      `run:${key("b")}`,
    ]);
    // A week later it is gone from Recently closed and from storage.
    const week = later + 7 * 24 * 3_600_000 + 1;
    expect(inboxEndedRuns(gone, board([]).desks, week)).toEqual([]);
    expect(noteSeenRuns(gone, read(board([])), week)).toEqual({});
  });

  it("ends a job only once its own Board reads whole, and changes nothing twice (closing xc#4)", () => {
    const seen = noteSeenRuns({}, read(board([run("a")])), now);
    const unread = [
      read(board([]), [status(SOURCE, "read failed")]),
      { ...read(board([])), unasked: ["env"] },
      read(board(undefined)),
      // board.py publishes no jobs, or drops one, when it can't read runs.json.
      read(board([], { errors: ["runs.json: Expecting value: line 1 column 1 (char 0)"] })),
    ];
    for (const unknown of unread) {
      expect(noteSeenRuns(seen, unknown, later)).toBe(seen);
      expect(boardRunState(unknown, key("a"))).toBe("unknown");
    }
    expect(boardRunState(read(board([], { errors: ["ask.md: no title"] })), key("a"))).toBe("gone");
    expect(noteSeenRuns(seen, read(board([run("a")])), later)).toBe(seen);
  });

  const alpha = "t3-environment:env/alpha";
  const beta = "t3-environment:env/beta";

  it("records and ends the healthy Board's jobs while another on its machine fails (closing xc#6)", () => {
    const alphaFailed = (runs: object[]) =>
      read(mergeBoards([loaded(runs, { source: beta, name: "Beta" })], "env")!, [
        status(alpha, "read failed"),
        status(beta),
      ]);
    const seen = noteSeenRuns({}, alphaFailed([run("lint")]), now);
    const done = noteSeenRuns(seen, alphaFailed([]), later);
    expect(
      inboxEndedRuns(done, alphaFailed([]).data!.desks, later).map((entry) => entry.title),
    ).toEqual(["Job lint"]);
  });

  it("keeps two Boards' desks of one name apart as either fails (closing xc#5)", () => {
    const both = read(
      mergeBoards(
        [
          loaded([run("build")], { source: alpha, name: "Alpha" }),
          loaded([run("test")], { source: beta, name: "Beta" }),
        ],
        "env",
      )!,
      [status(alpha), status(beta)],
    );
    const seen = noteSeenRuns({}, both, now);
    expect(inboxRuns(both.data!.desks).map((entry) => entry.key)).toEqual([
      key("build", alpha),
      key("test", beta),
    ]);
    // After a reload Alpha fails its first read, so Beta's desk takes the bare slug.
    const alphaFailed = (runs: object[]) =>
      read(mergeBoards([loaded(runs, { source: beta, name: "Beta" })], "env")!, [
        status(alpha, "read failed"),
        status(beta),
      ]);
    const partial = noteSeenRuns(seen, alphaFailed([run("test"), run("lint")]), later);
    expect(boardRunState(alphaFailed([]), key("build", alpha))).toBe("unknown");
    expect(inboxEndedRuns(partial, alphaFailed([]).data!.desks, later)).toEqual([]);
    const done = noteSeenRuns(partial, alphaFailed([]), later);
    expect(
      inboxEndedRuns(done, both.data!.desks, later).map((entry) => [entry.desk.name, entry.key]),
    ).toEqual([["Beta", `run:${key("lint", beta)}`]]);
  });

  it("settles on the newest read when two windows note different Boards (r2 #2)", () => {
    const at = (readAt: number, runs: object[]) =>
      read(board(runs), [status(SOURCE, null, readAt)]);
    const hidden = at(1, [run("ending")]);
    const shown = at(2, [run("starting")]);
    const seen = noteSeenRuns(noteSeenRuns({}, hidden, now), shown, now);
    expect(inboxEndedRuns(seen, shown.data!.desks, later).map((entry) => entry.key)).toEqual([
      `run:${key("ending")}`,
    ]);
    expect(noteSeenRuns(seen, hidden, later)).toBe(seen);
    expect(noteSeenRuns(seen, shown, later)).toBe(seen);
    // Once the hidden window reads again, its Board counts.
    const caughtUp = at(3, []);
    expect(
      inboxEndedRuns(noteSeenRuns(seen, caughtUp, later), caughtUp.data!.desks, later),
    ).toHaveLength(2);
  });
});
