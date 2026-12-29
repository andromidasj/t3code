import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import { withWrittenSteps } from "./writtenSteps";

const step = (
  id: string,
  latestUserAuthoredMessageAt: unknown,
  lineage: Partial<OrchestrationV2ThreadShell["lineage"]> = {},
) =>
  ({
    id,
    latestUserAuthoredMessageAt,
    lineage: { workflowStep: true, relationshipToParent: null, ...lineage },
  }) as unknown as OrchestrationV2ThreadShell;

const WROTE = "2026-11-28T10:00:00.000Z";

describe("workflow steps the user wrote in", () => {
  it("lists only those, and keeps each row while its thread holds still", () => {
    const threads = [
      step("written", WROTE),
      step("never", null),
      step("older-server", undefined),
      step("side-chat", WROTE, { sideChat: true }),
      step("subagent", WROTE, { relationshipToParent: "subagent" }),
    ];
    const next = withWrittenSteps(threads);
    expect(
      next.filter((thread) => thread.lineage.workflowStep !== true).map(({ id }) => id),
    ).toEqual(["written"]);
    expect(withWrittenSteps([...threads])[0]).toBe(next[0]);
    const unwritten = threads.slice(1);
    expect(withWrittenSteps(unwritten)).toBe(unwritten);
  });
});
