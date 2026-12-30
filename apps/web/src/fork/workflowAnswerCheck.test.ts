import type { WorkflowStep } from "@t3tools/contracts/workflow";
import { describe, expect, it } from "vite-plus/test";

import { workflowAnswerFate } from "./workflowAnswerCheck";
import { askAboutThread } from "./workflowAskAbout";

const at = (minute: number | null) =>
  minute === null ? null : `2026-12-07T10:${String(minute).padStart(2, "0")}:00.000Z`;
const step = (
  kind: WorkflowStep["kind"],
  name: string,
  ended: number | null,
  more: Partial<WorkflowStep> = {},
) =>
  ({
    kind,
    name,
    status: ended === null ? "running" : "completed",
    detail: null,
    result: null,
    endedAt: at(ended),
    threadId: null,
    environmentId: null,
    ...more,
  }) as WorkflowStep;

describe("a workflow question", () => {
  it("tells an answer the run took from one that came too late", () => {
    const question = { name: "ship", askedAt: at(10)! };
    const given = { choice: "Leave", reason: "Not yet" };
    const fate = (...steps: WorkflowStep[]) => workflowAnswerFate(steps, question, given);
    const answered = (ended: number, result: WorkflowStep["result"]) =>
      step("ask", "ship", ended, { result });
    expect(fate(answered(12, { choice: "Leave", reason: "Not yet" }))).toBe("used");
    expect(fate(answered(12, { choice: "Merge" }))).toEqual({ choice: "Merge" });
    // The same choice with another's words isn't this answer either.
    expect(fate(answered(12, { choice: "Leave" }))).toEqual({ choice: "Leave" });
    expect(fate(answered(12, { withdrawn: { by: "agent" } }))).toEqual({ choice: null });
    // Not known yet: still open, or read before it was asked again under the same name.
    expect(fate(step("ask", "ship", null))).toBeNull();
    expect(fate(answered(5, { choice: "Merge" }))).toBeNull();
    // Read after the step ended and before its answer was written, unlike one that timed out.
    expect(fate(answered(12, null))).toBeNull();
    // A long one is kept as cut text, which doesn't say whose it was.
    expect(fate(answered(12, '{"choice":"Leave","reason":"Not y…'))).toBeNull();
    expect(fate(step("ask", "ship", 12, { detail: "timed out" }))).toEqual({ choice: null });
  });

  it("is asked about in the latest finished agent's thread, once the steps reach it", () => {
    const question = { name: "ship", thread: { threadId: "b", environmentId: null } };
    const first = step("agent", "build", 9, { threadId: "a" });
    const second = step("agent", "check", 5, { threadId: "b" });
    const open = step("ask", "ship", null);
    expect(askAboutThread(question, [first, second, open])?.threadId).toBe("a");
    expect(askAboutThread(question, [first, second])).toBeNull();
    expect(askAboutThread(question, [open])?.threadId).toBe("b");
  });
});
