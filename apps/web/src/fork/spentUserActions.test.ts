import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { hasSpentMark, unspentThreadTasks, withoutSpentUserActions } from "./spentUserActions";

const at = (minute: number) => `2026-12-07T10:${String(minute).padStart(2, "0")}:00.000Z`;

const thread = (input: {
  readonly wrote: number;
  readonly run: number;
  /** When the latest run was asked for, where it waits behind the one at work. */
  readonly queued?: number;
  readonly marks: readonly (number | undefined)[];
  readonly kind?: "command" | "background_task";
}) =>
  ({
    id: "thread",
    title: "Sign in",
    lineage: { relationshipToParent: null },
    status: "completed",
    latestRunId: "run",
    archivedAt: null,
    settledAt: null,
    deletedAt: null,
    pendingRuntimeRequest: null,
    createdAt: DateTime.makeUnsafe(at(0)),
    updatedAt: DateTime.makeUnsafe(at(50)),
    latestUserMessageAt: DateTime.makeUnsafe(at(input.wrote)),
    latestUserAuthoredMessageAt: DateTime.makeUnsafe(at(input.wrote)),
    latestRunRequestedAt: DateTime.makeUnsafe(at(input.queued ?? input.run)),
    latestRunStartedAt: DateTime.makeUnsafe(at(input.run)),
    pendingBackgroundTasks: input.marks.map((mark, index) => ({
      taskId: `task-${index}`,
      kind: input.kind ?? "command",
      awaited: true,
      needsUserAction: true,
      ...(mark === undefined ? {} : { needsUserActionAt: at(mark) }),
    })),
  }) as unknown as OrchestrationV2ThreadShell;

const status = (shell: OrchestrationV2ThreadShell) =>
  resolveThreadListStatus(
    presentThreadShell(EnvironmentId.make("mac"), withoutSpentUserActions([shell])[0]!),
  );

describe("a background task that waits on the user", () => {
  it("counts until the user writes after it and a later run replies, then never as Working", () => {
    expect(status(thread({ wrote: 5, run: 5, marks: [6] }))).toBe("action");
    expect(status(thread({ wrote: 7, run: 7, marks: [6] }))).toBe("ready");
    expect(status(thread({ wrote: 7, run: 7, marks: [6], kind: "background_task" }))).toBe("ready");
    // Steered into the run that set it, or with no time to compare, it still counts.
    expect(status(thread({ wrote: 7, run: 5, marks: [6] }))).toBe("action");
    expect(status(thread({ wrote: 7, run: 7, marks: [undefined] }))).toBe("action");
    // As it does while the message waits behind that run.
    expect(status(thread({ wrote: 7, run: 5, queued: 7, marks: [6] }))).toBe("action");
    // One taken back leaves the run before it as the latest, though that started after the mark.
    expect(status(thread({ wrote: 8, run: 7, marks: [6] }))).toBe("action");
    // As does a mark from the later run, beside a spent one.
    expect(status(thread({ wrote: 7, run: 7, marks: [6, 8] }))).toBe("action");
  });

  it("reads as plain work in the thread, and leaves other threads as they are", () => {
    const shell = thread({ wrote: 7, run: 7, marks: [6] });
    const shown = presentThreadShell(EnvironmentId.make("mac"), shell);
    expect(unspentThreadTasks(shown, shell.pendingBackgroundTasks!)).toEqual([
      { taskId: "task-0", kind: "command" },
    ]);
    expect(hasSpentMark(withoutSpentUserActions([shell])[0]!)).toBe(true);
    expect(hasSpentMark(shell)).toBe(false);
    const waiting = [thread({ wrote: 5, run: 5, marks: [6] })];
    expect(withoutSpentUserActions(waiting)).toBe(waiting);
  });
});
