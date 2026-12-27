import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { actionNeededKind, buildActionNeeded } from "./actionNeeded.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

const env = EnvironmentId.make("env");
const desk = ProjectId.make("desk");
const code = ProjectId.make("code");

function shell(
  id: string,
  options: {
    readonly project?: ProjectId;
    readonly from?: string;
    readonly approval?: boolean;
    readonly input?: boolean;
    readonly plan?: boolean;
    readonly subagent?: "approval" | "user_input";
    readonly user?: boolean;
    readonly updatedAt?: string;
    readonly settled?: boolean;
  } = {},
) {
  const base = makeThreadFixture({
    environmentId: env,
    id: ThreadId.make(id),
    projectId: options.project ?? desk,
    title: id,
    ...(options.settled ? { settledOverride: "settled" as const } : {}),
  });
  return {
    ...base,
    source: { ...base.source, createdBy: options.user ? ("user" as const) : ("agent" as const) },
    delegatedFrom:
      options.from === undefined
        ? null
        : { environmentId: env, threadId: ThreadId.make(options.from), title: "" },
    hasPendingApprovals: options.approval ?? false,
    hasPendingUserInput: options.input ?? false,
    hasActionableProposedPlan: options.plan ?? false,
    pendingSubagentRequest: options.subagent ?? null,
    updatedAt: options.updatedAt ?? base.updatedAt,
  };
}

const key = sidebarThreadKey;
const NOW = "2026-11-28T12:00:00.000Z";
const RULES = { now: NOW, localLastVisitedAt: {} };

describe("actionNeededKind", () => {
  it("reads approvals, a subagent's included, apart from questions and plans", () => {
    expect(actionNeededKind(shell("a", { approval: true, input: true }), RULES)).toBe("approval");
    expect(actionNeededKind(shell("s", { subagent: "approval" }), RULES)).toBe("approval");
    expect(actionNeededKind(shell("i", { input: true }), RULES)).toBe("input");
    expect(actionNeededKind(shell("p", { plan: true }), RULES)).toBe("input");
    expect(actionNeededKind(shell("q", { subagent: "user_input" }), RULES)).toBe("input");
    expect(actionNeededKind(shell("idle"), RULES)).toBeNull();
  });
});

describe("buildActionNeeded", () => {
  const parent = shell("parent", { user: true });
  const olderInput = shell("older input", {
    from: "parent",
    input: true,
    updatedAt: "2026-11-28T09:00:00.000Z",
  });
  const newerInput = shell("newer input", {
    from: "parent",
    plan: true,
    updatedAt: "2026-11-28T11:00:00.000Z",
  });
  const olderApproval = shell("older approval", {
    from: "parent",
    approval: true,
    updatedAt: "2026-11-28T08:00:00.000Z",
  });
  const newerApproval = shell("newer approval", {
    from: "parent",
    approval: true,
    updatedAt: "2026-11-28T10:00:00.000Z",
  });
  const threads = [parent, olderInput, newerInput, olderApproval, newerApproval];
  const base = {
    threads,
    unlistedChildKeys: new Set<string>(),
    visibleKeys: new Set<string>(),
    routeThreadKey: null,
    ...RULES,
    spaces: null,
  };

  it("lists approvals first, then input, newest first in each, with their parent", () => {
    const rows = buildActionNeeded(base);
    expect(rows.map((row) => row.thread.id)).toEqual([
      "newer approval",
      "older approval",
      "newer input",
      "older input",
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["approval", "approval", "input", "input"]);
    expect(rows.every((row) => row.parent === parent)).toBe(true);
    expect(rows.every((row) => row.spaceId === null)).toBe(true);
  });

  it("is empty when nothing waits", () => {
    expect(
      buildActionNeeded({ ...base, threads: [parent, shell("lane", { from: "parent" })] }),
    ).toEqual([]);
  });

  it("leaves out threads the sidebar shows and the open thread", () => {
    const rows = buildActionNeeded({
      ...base,
      visibleKeys: new Set([key(newerApproval), key(olderInput)]),
      routeThreadKey: key(newerInput),
    });
    expect(rows.map((row) => row.thread.id)).toEqual(["older approval"]);
  });

  it("covers background lanes and delegated tasks only, not the user's own or a 👉 report", () => {
    const mine = shell("mine", { user: true, approval: true });
    const pointer = shell("👉 pick one", { from: "parent", input: true });
    const unlisted = shell("unlisted", { user: true, from: "parent", input: true });
    const rows = buildActionNeeded({
      ...base,
      threads: [parent, mine, pointer, unlisted],
      unlistedChildKeys: new Set([key(unlisted)]),
    });
    expect(rows.map((row) => row.thread.id)).toEqual(["unlisted"]);
  });

  it("follows placement overrides", () => {
    const rows = buildActionNeeded({
      ...base,
      placementOverrides: { [key(olderInput)]: "main", [key(parent)]: "background" },
    });
    expect(rows.map((row) => row.thread.id)).not.toContain("older input");
  });

  it("lists a lane whose run ended blocked until the user opens it", () => {
    const lane = shell("lane", { from: "parent" });
    const blocked = {
      ...lane,
      source: { ...lane.source, latestRunPermissionDenied: true },
      latestRun: {
        runId: RunId.make("run"),
        status: "completed" as const,
        requestedAt: null,
        startedAt: null,
        completedAt: "2026-11-28T11:00:00.000Z",
        assistantMessageId: null,
      },
    };
    const kinds = (thread: typeof blocked, localLastVisitedAt = {}) =>
      buildActionNeeded({ ...base, localLastVisitedAt, threads: [parent, thread] }).map(
        (row) => row.kind,
      );
    expect(kinds(blocked)).toEqual(["input"]);
    expect(kinds({ ...blocked, hasPendingApprovals: true })).toEqual(["approval"]);
    expect(kinds(blocked, { [key(blocked)]: NOW })).toEqual([]);
  });

  it("skips settled threads", () => {
    const settled = shell("settled", { from: "parent", approval: true, settled: true });
    expect(buildActionNeeded({ ...base, threads: [parent, settled] })).toEqual([]);
  });

  it("names the Space to switch to for a thread in another Space, its parent's first", () => {
    const lane = shell("lane", { from: "parent", project: code, approval: true });
    const spaceIdsByThreadKey = new Map([
      [key(parent), ["bots"]],
      // A lane lists in its own project's Space and its parent's.
      [key(lane), ["code", "bots"]],
    ]);
    const rows = (shownSpaceId: string) =>
      buildActionNeeded({
        ...base,
        threads: [parent, lane],
        spaces: { shownSpaceId, spaceIdsByThreadKey },
      });
    expect(rows("home")[0]!.spaceId).toBe("bots");
    // The shown Space lists it: no switch.
    expect(rows("code")[0]!.spaceId).toBeNull();
    expect(rows("bots")[0]!.spaceId).toBeNull();
  });
});
