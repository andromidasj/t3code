import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowRun, WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import { describe, expect, it } from "vite-plus/test";

import { HOME_SPACE, type SidebarSpace } from "./spaces.logic";
import {
  isQuietHelper,
  spaceWorkflowSnapshot,
  spaceWorkflowSlug,
  threadRuns,
  threadWorkflowQuestions,
  waitingWorkflows,
  workflowWaits,
} from "./spaceWorkflows.logic";

const LAPTOP = EnvironmentId.make("env-laptop");
const TOWER = EnvironmentId.make("env-tower");
const harbour: SidebarSpace = { ...HOME_SPACE, id: "harbour", name: "Harbour Café" };
const garden: SidebarSpace = { ...HOME_SPACE, id: "garden", name: "Garden", workflowTag: "plants" };
const resolved = { spaces: [harbour, garden], defaultSpace: harbour };

const run = (runId: string, over: Partial<WorkflowRun> = {}): WorkflowRun => ({
  runId,
  workflow: "tides",
  version: 1,
  title: runId,
  status: "running",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-01T10:00:00.000Z",
  endedAt: null,
  ...over,
});

const list = (
  runs: readonly WorkflowRun[],
  asking: readonly string[] = [],
  unlisted?: WorkflowRunsSnapshot["unlisted"],
): WorkflowRunsSnapshot => ({
  workflows: [],
  runs,
  questions: asking.map((runId) => ({
    runId,
    name: "ok",
    request: { title: "Merge it?" },
    askedAt: "2026-03-01T10:00:00.000Z",
    thread: null,
  })),
  ...(unlisted === undefined ? {} : { unlisted }),
});

const waiting = (...listed: Parameters<typeof list>) => waitingWorkflows(list(...listed));

describe("workflows by Space", () => {
  it("counts questions and runs paused for a person, on every machine, by the Space's tag", () => {
    const waits = workflowWaits(
      [
        {
          environmentId: LAPTOP,
          reached: true,
          snapshot: waiting(
            [
              run("asks", { tags: ["space:harbour-cafe"], status: "waiting" }),
              run("paused-asks", { tags: ["space:plants"], status: "paused" }),
              run("retries", { status: "paused", resumesAt: "2026-03-01T11:00:00.000Z" }),
              run("works"),
            ],
            ["asks", "paused-asks"],
          ),
        },
        {
          environmentId: TOWER,
          reached: true,
          snapshot: waiting([
            run("paused", { tags: ["nightly", "space:plants"], status: "paused" }),
          ]),
        },
      ],
      resolved,
    );
    expect(waits.bySpace.get("harbour")?.count).toBe(1);
    expect(waits.bySpace.get("garden")?.count).toBe(2);
    expect(waits.bySpace.get("garden")?.machines.map((machine) => machine.environmentId)).toEqual([
      LAPTOP,
      TOWER,
    ]);
  });

  it("gives a run with no tag, or one no Space has, to the default Space, and a child its parent's", () => {
    const snapshot = list(
      [
        run("untagged"),
        run("unknown", { tags: ["space:elsewhere"] }),
        run("parent", { tags: ["space:plants"] }),
        run("child", { parentRunId: "parent" }),
      ],
      ["untagged", "unknown", "child"],
    );
    const shown = (spaceId: string) =>
      spaceWorkflowSnapshot(snapshot, resolved, spaceId).questions.map(({ runId }) => runId);
    expect(shown("harbour")).toEqual(["untagged", "unknown"]);
    expect(shown("garden")).toEqual(["child"]);
  });

  it("keeps what a full list leaves out apart, since its Space can't be told", () => {
    const waits = workflowWaits(
      [
        {
          environmentId: LAPTOP,
          reached: true,
          snapshot: waiting([], [], { runs: 2, questions: 3 }),
        },
      ],
      resolved,
    );
    expect(waits.bySpace.size).toBe(0);
    expect(waits.unlisted).toBe(3);
  });

  it("counts the same from what is kept of a machine that can't be reached", () => {
    const snapshot = list(
      [
        run("parent", { tags: ["space:plants"] }),
        run("child", { parentRunId: "parent" }),
        run("paused", { status: "paused" }),
        run("works"),
      ],
      ["child"],
    );
    const kept = waitingWorkflows(snapshot);
    expect(kept.runs.map(({ runId }) => runId)).toEqual(["parent", "child", "paused"]);
    const waits = workflowWaits(
      [{ environmentId: LAPTOP, snapshot: kept, reached: false }],
      resolved,
    );
    expect(waits.bySpace.get("garden")).toMatchObject({ count: 1, machines: [{ reached: false }] });
    expect(waits.bySpace.get("harbour")?.count).toBe(1);
  });

  it("gives a thread the open questions of its own machine's runs tagged for it", () => {
    const snapshot = list(
      [
        run("merge", { tags: ["space:plants", "thread:t1"] }),
        run("child", { parentRunId: "merge" }),
        run("other", { tags: ["thread:t2"] }),
        run("quiet", { tags: ["thread:t1"] }),
      ],
      ["merge", "child", "other"],
    );
    const machines = [
      { environmentId: LAPTOP, snapshot: waitingWorkflows(snapshot), reached: false },
      { environmentId: TOWER, snapshot: null, reached: false },
    ];
    const of = (environmentId: EnvironmentId, threadId: string) =>
      threadWorkflowQuestions(machines, resolved, { environmentId, threadId });
    const question = { name: "ok", title: "Merge it?", spaceId: "garden", reached: false };
    expect(of(LAPTOP, "t1")).toEqual([
      { ...question, runId: "merge", environmentId: LAPTOP },
      { ...question, runId: "child", environmentId: LAPTOP },
    ]);
    expect(of(LAPTOP, "t")).toEqual([]);
    expect(of(TOWER, "t1")).toEqual([]);
  });

  it("tells how a thread's runs stand, by what they and the runs they invoked wait for", () => {
    const main = run("main", { tags: ["thread:t1"], status: "waiting" });
    const child = (over: Partial<WorkflowRun> = {}) =>
      run("child", { parentRunId: "main", ...over });
    const ended = "2026-03-01T11:00:00.000Z";
    const stand = (...listed: Parameters<typeof list>) => {
      const work = threadRuns(list(...listed)).get("t1");
      return work && [work.moving, work.waiting, work.endedAt];
    };
    expect(stand([main])).toEqual([true, false, 0]);
    expect(stand([main, child()], ["child"])).toEqual([true, true, 0]);
    expect(stand([main, child({ status: "paused" })])).toEqual([true, true, 0]);
    expect(stand([{ ...main, retired: true }])).toEqual([true, true, 0]);
    // A step's own run ends for the run it belongs to, not for the thread.
    expect(stand([main, child({ status: "completed", endedAt: ended })])).toEqual([true, false, 0]);
    expect(stand([{ ...main, status: "stopped", endedAt: ended }])).toEqual([
      false,
      false,
      Date.parse(ended),
    ]);
    const check = run("check", { tags: ["thread:t1", "helper"] });
    expect(stand([check])).toEqual([false, false, 0]);
    // One that stopped on its own is something to come back for; one that is done isn't.
    expect(stand([main, { ...check, status: "completed", endedAt: ended }])).toEqual([
      true,
      false,
      0,
    ]);
    expect(stand([main, { ...check, status: "stopped", endedAt: ended }])).toEqual([
      true,
      false,
      Date.parse(ended),
    ]);
    // One that only waits for someone else is no work, until it ends.
    const wait = run("wait", { tags: ["thread:t1", "waiting"], title: "Robin, the launch date" });
    expect(stand([wait])).toEqual([false, false, 0]);
    expect(stand([wait, main])).toEqual([true, false, 0]);
    expect(stand([{ ...wait, status: "completed", endedAt: ended }])).toEqual([
      false,
      false,
      Date.parse(ended),
    ]);
    expect(threadRuns(list([wait, main])).get("t1")?.waits).toEqual([
      { id: "run:wait", what: wait.title, since: Date.parse(wait.startedAt) },
    ]);
    expect(stand([run("other", { tags: ["thread:t2"] })])).toBeUndefined();
    expect(stand([main], [], { runs: 1, questions: 0 })).toBeUndefined();
    // A blank tag names no thread, and would be no thread id.
    expect(threadRuns(list([run("blank", { tags: ["thread:", "thread: "] })])).size).toBe(0);
  });

  it("leaves a helper run out of All runs unless it or one it started is paused, failed or asks", () => {
    const quiet = (over: Partial<WorkflowRun>, child?: Partial<WorkflowRun>) =>
      isQuietHelper({
        run: run("check", { tags: ["space:garden", "helper"], ...over }),
        questions: [],
        children:
          child === undefined ? [] : [{ run: run("part", child), questions: [], children: [] }],
      });
    expect(quiet({})).toBe(true);
    expect(quiet({ status: "completed" }, { status: "completed" })).toBe(true);
    expect(quiet({ tags: ["space:garden"] })).toBe(false);
    expect(quiet({ status: "paused" })).toBe(false);
    expect(quiet({ status: "stopped" })).toBe(false);
    expect(quiet({}, { status: "paused" })).toBe(false);
    const asked = list([], ["check"]).questions;
    expect(
      isQuietHelper({ run: run("check", { tags: ["helper"] }), questions: asked, children: [] }),
    ).toBe(false);
  });

  it("takes a tag typed with or without its prefix", () => {
    expect(spaceWorkflowSlug({ name: "Garden", workflowTag: "space:Plants" })).toBe("plants");
    expect(spaceWorkflowSlug({ name: "Harbour Café" })).toBe("harbour-cafe");
  });
});
