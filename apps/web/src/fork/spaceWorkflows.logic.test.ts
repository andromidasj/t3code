import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowRun, WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import { describe, expect, it } from "vite-plus/test";

import { HOME_SPACE, type SidebarSpace } from "./spaces.logic";
import { spaceWorkflowSnapshot, spaceWorkflowSlug, workflowWaits } from "./spaceWorkflows.logic";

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
    request: {},
    askedAt: "2026-03-01T10:00:00.000Z",
    thread: null,
  })),
  ...(unlisted === undefined ? {} : { unlisted }),
});

describe("workflows by Space", () => {
  it("counts questions and runs paused for a person, on every machine, by the Space's tag", () => {
    const waits = workflowWaits(
      [
        {
          environmentId: LAPTOP,
          snapshot: list(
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
          snapshot: list([run("paused", { tags: ["nightly", "space:plants"], status: "paused" })]),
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
      [{ environmentId: LAPTOP, snapshot: list([], [], { runs: 2, questions: 3 }) }],
      resolved,
    );
    expect(waits.bySpace.size).toBe(0);
    expect(waits.unlisted).toBe(3);
  });

  it("takes a tag typed with or without its prefix", () => {
    expect(spaceWorkflowSlug({ name: "Garden", workflowTag: "space:Plants" })).toBe("plants");
    expect(spaceWorkflowSlug({ name: "Harbour Café" })).toBe("harbour-cafe");
  });
});
