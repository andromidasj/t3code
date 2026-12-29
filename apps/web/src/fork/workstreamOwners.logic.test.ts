import {
  presentThreadShell,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { sidebarThreadKey } from "./sidebarHierarchy";
import {
  ownerEdges,
  ownerFromFirstItem,
  ownerFromLaunch,
  ownersToRead,
  resolveOwnership,
  topOwner,
  type LaneOwners,
} from "./workstreamOwners.logic";

const AT = DateTime.makeUnsafe("2026-12-28T12:00:00.000Z");
const HERE = EnvironmentId.make("here");
const THERE = EnvironmentId.make("there");
const instance = ProviderInstanceId.make("claude");

function shell(
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
  environmentId = HERE,
): EnvironmentThreadShell {
  const threadId = ThreadId.make(id);
  return presentThreadShell(environmentId, {
    id: threadId,
    projectId: ProjectId.make("repo"),
    title: id,
    providerInstanceId: instance,
    modelSelection: { instanceId: instance, model: "claude-opus" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "agent",
    creationSource: "mcp",
    latestRunId: RunId.make(`${id}-run`),
    latestRunCompletedAt: AT,
    activeRunId: null,
    activityRunStatus: null,
    status: "completed",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: AT,
    latestUserAuthoredMessageAt: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  });
}

const users = (id: string, overrides: Partial<OrchestrationV2ThreadShell> = {}, env = HERE) =>
  shell(
    id,
    { createdBy: "user", creationSource: "web", latestUserAuthoredMessageAt: AT, ...overrides },
    env,
  );
const childOf = (parent: string, relationship: "subagent" | "fork" = "subagent") => ({
  lineage: {
    rootThreadId: ThreadId.make(parent),
    parentThreadId: ThreadId.make(parent),
    relationshipToParent: relationship,
  },
});
const key = sidebarThreadKey;
const at = (id: string, environmentId = HERE) => key({ environmentId, id: ThreadId.make(id) });
const owned = (entries: Record<string, string | null>): LaneOwners =>
  new Map(
    Object.entries(entries).map(([lane, owner]) => [
      lane,
      owner === null ? null : { key: owner, title: null },
    ]),
  );
const topOf = (
  thread: EnvironmentThreadShell,
  threads: EnvironmentThreadShell[],
  owners: LaneOwners,
) => topOwner(key(thread), resolveOwnership(threads, owners));

const message = (
  fields: Partial<Extract<OrchestrationV2TurnItem, { type: "user_message" }>>,
): OrchestrationV2TurnItem =>
  ({
    type: "user_message",
    createdBy: "agent",
    text: "Brief",
    ...fields,
  }) as OrchestrationV2TurnItem;

describe("who a lane's records name", () => {
  const lane = { environmentId: THERE, threadId: ThreadId.make("lane") };

  it("reads a sender on the lane's own machine and one on a linked machine", () => {
    expect(ownerFromFirstItem(lane, message({ senderThreadId: ThreadId.make("hub") }))).toEqual({
      key: at("hub", THERE),
      title: null,
    });
    expect(
      ownerFromFirstItem(
        lane,
        message({
          linkedSender: { environmentId: HERE, threadId: ThreadId.make("hub"), title: "Hub" },
        }),
      ),
    ).toEqual({ key: at("hub"), title: "Hub" });
    expect(ownerFromLaunch(lane, { threadId: ThreadId.make("hub") })?.key).toBe(at("hub", THERE));
  });

  it("names none for the user's message, no sender, or the lane itself", () => {
    const hub = ThreadId.make("hub");
    expect(ownerFromFirstItem(lane, null)).toBeNull();
    expect(ownerFromFirstItem(lane, message({}))).toBeNull();
    expect(
      ownerFromFirstItem(lane, message({ createdBy: "user", senderThreadId: hub })),
    ).toBeNull();
    expect(ownerFromFirstItem(lane, message({ senderThreadId: lane.threadId }))).toBeNull();
    expect(ownerFromLaunch(lane, undefined)).toBeNull();
  });
});

describe("resolveOwnership", () => {
  it("follows a chain across machines to the thread the user started", () => {
    const hub = users("hub");
    const lane = shell("lane", {}, THERE);
    const task = shell("task", childOf("lane"), THERE);
    const back = shell("back");
    const threads = [hub, lane, task, back];
    const owners = owned({ [key(lane)]: key(hub), [key(back)]: key(task) });
    expect(topOf(back, threads, owners)).toBe(key(hub));
    expect(ownerEdges(threads, resolveOwnership(threads, owners))).toEqual(
      new Map([
        [key(lane), key(hub)],
        [key(back), key(task)],
      ]),
    );
  });

  it("lets lineage decide before a delegation, and a delegation before a message", () => {
    const [hub, other] = [users("hub"), users("other")];
    const delegatedFrom = { environmentId: HERE, threadId: ThreadId.make("other"), title: "Other" };
    const both = shell("both", { ...childOf("hub"), delegatedFrom });
    const delegated = shell("delegated", { delegatedFrom }, THERE);
    const threads = [hub, other, both, delegated];
    const owners = owned({ [key(delegated)]: key(hub) });
    expect(topOf(both, threads, owners)).toBe(key(hub));
    expect(topOf(delegated, threads, owners)).toBe(key(other));
  });

  it("keeps a lane under its launcher once the user writes in it or pins it", () => {
    const hub = users("hub");
    const lane = shell("lane", { latestUserAuthoredMessageAt: AT, pinnedAt: AT });
    expect(topOf(lane, [hub, lane], owned({ [key(lane)]: key(hub) }))).toBe(key(hub));
  });

  it("keeps lanes under a launcher that is settled", () => {
    const hub = users("hub", { settledOverride: "settled", settledAt: AT });
    const lane = shell("lane");
    expect(topOf(lane, [hub, lane], owned({ [key(lane)]: key(hub) }))).toBe(key(hub));
  });

  it("says a launcher it can't find is missing, by the name it had, and never guesses one", () => {
    const named = shell("named");
    const plain = shell("plain");
    const orphan = shell("orphan", childOf("gone"));
    const twin = users("named");
    const ownership = resolveOwnership(
      [named, plain, orphan, { ...twin, id: ThreadId.make("twin") }],
      new Map([
        [key(named), { key: at("gone", THERE), title: "Boat repairs" }],
        [key(plain), null],
      ]),
    );
    expect(ownership.get(key(named))).toEqual({ kind: "missing", title: "Boat repairs" });
    expect(ownership.get(key(orphan))).toEqual({ kind: "missing", title: null });
    expect(ownership.get(key(plain))).toEqual({ kind: "none" });
  });

  it("breaks a loop: its members stand alone, and what hangs off one stays under it", () => {
    const [a, b, tail] = [shell("a"), shell("b"), shell("tail")];
    const threads = [tail, a, b];
    const owners = owned({ [key(a)]: key(b), [key(b)]: key(a), [key(tail)]: key(a) });
    expect(topOf(a, threads, owners)).toBe(key(a));
    expect(topOf(b, threads, owners)).toBe(key(b));
    expect(topOf(tail, threads, owners)).toBe(key(a));
  });

  it("leaves a fork the user made on its own, and an agent's fork under its source", () => {
    const hub = users("hub");
    const mine = users("mine", childOf("hub", "fork"));
    const theirs = shell("theirs", childOf("hub", "fork"));
    const threads = [hub, mine, theirs];
    expect(topOf(mine, threads, new Map())).toBe(key(mine));
    expect(topOf(theirs, threads, new Map())).toBe(key(hub));
  });
});

describe("ownersToRead", () => {
  it("asks for the unread top of each thread once, in order, up to the limit", () => {
    const hub = users("hub");
    const lane = shell("lane");
    const task = shell("task", childOf("lane"));
    const others = ["x", "y", "z"].map((id) => shell(id));
    const threads = [hub, lane, task, ...others];
    const byKey = new Map(threads.map((thread) => [key(thread), thread]));
    const read = (owners: LaneOwners, limit: number) =>
      ownersToRead(
        [task, lane, hub, ...others],
        byKey,
        resolveOwnership(threads, owners),
        limit,
      ).map((thread) => thread.id);
    expect(read(new Map(), 2)).toEqual(["lane", "x"]);
    expect(read(owned({ [key(lane)]: key(hub), [at("x")]: null }), 9)).toEqual(["y", "z"]);
    // One no read would answer takes nobody's turn.
    const canRead = (thread: EnvironmentThreadShell) => thread.id !== "x";
    const turns = ownersToRead(threads, byKey, resolveOwnership(threads, new Map()), 2, canRead);
    expect(turns.map((thread) => thread.id)).toEqual(["lane", "y"]);
  });
});
