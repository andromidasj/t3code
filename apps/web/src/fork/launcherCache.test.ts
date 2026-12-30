import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { createLauncherCache, type LauncherReader } from "./launcherCache";
import type { LaneSender, LaunchedLaneRef } from "./launchedLanes";
import { sidebarThreadKey } from "./sidebarHierarchy";

const env = EnvironmentId.make("env");
const ref = (id: string): LaunchedLaneRef => ({ environmentId: env, threadId: ThreadId.make(id) });
const keyOf = (id: string) => sidebarThreadKey({ environmentId: env, id: ThreadId.make(id) });

/** A reader whose reads the test settles one by one. */
function controlledReader() {
  const calls: string[] = [];
  const open = new Map<
    string,
    { resolve: (sender: ThreadId | null) => void; reject: (cause: unknown) => void }
  >();
  const read: LauncherReader = (lane) => {
    calls.push(lane.threadId);
    return new Promise((resolve, reject) => open.set(lane.threadId, { resolve, reject }));
  };
  const settle = async (id: string, sender: string | null | Error) => {
    const entry = open.get(id)!;
    open.delete(id);
    if (sender instanceof Error) entry.reject(sender);
    else entry.resolve(sender === null ? null : ThreadId.make(sender));
    await Promise.resolve();
    await Promise.resolve();
  };
  return { read, calls, open, settle };
}

describe("createLauncherCache", () => {
  it("reads each lane once and keeps the answer", async () => {
    const cache = createLauncherCache({ concurrency: 2, retryAfterMs: 1_000 });
    const reader = controlledReader();
    let notified = 0;
    cache.subscribe(() => (notified += 1));

    cache.request([ref("lane"), ref("lane")], reader.read);
    cache.request([ref("lane")], reader.read);
    expect(reader.calls).toEqual(["lane"]);
    expect(cache.snapshot().has(keyOf("lane"))).toBe(false);

    await reader.settle("lane", "bot");
    expect(cache.snapshot().get(keyOf("lane"))).toBe("bot");
    expect(notified).toBe(1);

    const before = cache.snapshot();
    cache.request([ref("lane")], reader.read);
    expect(reader.calls).toEqual(["lane"]);
    expect(cache.snapshot()).toBe(before);
  });

  it("keeps a miss and never reads that lane again", async () => {
    const cache = createLauncherCache({ concurrency: 2, retryAfterMs: 1_000 });
    const reader = controlledReader();
    cache.request([ref("orphan")], reader.read);
    await reader.settle("orphan", null);
    expect(cache.snapshot().get(keyOf("orphan"))).toBeNull();
    expect(cache.snapshot().has(keyOf("orphan"))).toBe(true);
    cache.request([ref("orphan")], reader.read);
    expect(reader.calls).toEqual(["orphan"]);
  });

  it("reads at most `concurrency` lanes at a time, in order", async () => {
    const cache = createLauncherCache({ concurrency: 2, retryAfterMs: 1_000 });
    const reader = controlledReader();
    cache.request(
      ["a", "b", "c", "d", "e"].map((id) => ref(id)),
      reader.read,
    );
    expect(reader.calls).toEqual(["a", "b"]);
    expect(reader.open.size).toBe(2);

    await reader.settle("a", "bot");
    expect(reader.calls).toEqual(["a", "b", "c"]);
    expect(reader.open.size).toBe(2);

    // A lane already queued is not queued twice.
    cache.request([ref("d"), ref("e")], reader.read);
    await reader.settle("b", null);
    await reader.settle("c", "bot");
    await reader.settle("d", "bot");
    await reader.settle("e", "bot");
    expect(reader.calls).toEqual(["a", "b", "c", "d", "e"]);
    expect(reader.open.size).toBe(0);
    expect(cache.snapshot().size).toBe(5);
  });

  it("tries a failed read again only after the wait, and frees its slot", async () => {
    let now = 0;
    const cache = createLauncherCache({ concurrency: 1, retryAfterMs: 1_000, now: () => now });
    const reader = controlledReader();
    let notified = 0;
    cache.subscribe(() => (notified += 1));
    cache.request([ref("flaky"), ref("next")], reader.read);
    expect(cache.unanswered().size).toBe(0);
    await reader.settle("flaky", new Error("offline"));
    expect(notified).toBe(1);
    expect([...cache.unanswered()]).toEqual([keyOf("flaky")]);
    expect(cache.snapshot().has(keyOf("flaky"))).toBe(false);
    expect(reader.calls).toEqual(["flaky", "next"]);

    now = 999;
    cache.request([ref("flaky")], reader.read);
    expect(reader.calls).toEqual(["flaky", "next"]);

    await reader.settle("next", "bot");
    now = 1_000;
    cache.request([ref("flaky")], reader.read);
    expect(reader.calls).toEqual(["flaky", "next", "flaky"]);
    expect([...cache.unanswered()]).toEqual([keyOf("flaky")]);
    await reader.settle("flaky", "bot");
    expect(cache.unanswered().size).toBe(0);
    expect(cache.snapshot().get(keyOf("flaky"))).toBe("bot");
  });

  it("clears failures for a reconnected environment and notifies onAnswer", async () => {
    let now = 0;
    const otherEnv = EnvironmentId.make("other");
    const recorded: Array<[string, LaneSender]> = [];
    const cache = createLauncherCache({
      concurrency: 2,
      retryAfterMs: 60_000,
      now: () => now,
      initialSenders: new Map([[keyOf("seeded"), ThreadId.make("bot")]]),
      onAnswer: (laneKey, sender) => recorded.push([laneKey, sender]),
    });
    expect(cache.snapshot().get(keyOf("seeded"))).toBe("bot");

    const reader = controlledReader();
    cache.request(
      [ref("flaky"), { environmentId: otherEnv, threadId: ThreadId.make("other-flaky") }],
      reader.read,
    );
    await reader.settle("flaky", new Error("offline"));
    await reader.settle("other-flaky", new Error("offline"));

    now = 100;
    cache.clearFailuresForEnvironment(env);
    cache.request(
      [ref("flaky"), { environmentId: otherEnv, threadId: ThreadId.make("other-flaky") }],
      reader.read,
    );
    expect(reader.calls).toEqual(["flaky", "other-flaky", "flaky"]);
    await reader.settle("flaky", "bot");
    expect(recorded).toEqual([[keyOf("flaky"), ThreadId.make("bot")]]);
  });
});
