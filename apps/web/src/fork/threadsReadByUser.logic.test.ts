import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";

import { SENT_BY_SCRIPT, type LaneSender } from "./launchedLanes";
import { isInboxLane, sidebarThreadKey } from "./sidebarHierarchy";
import { threadNeed } from "./threadsInbox.logic";
import {
  launchersThatRead,
  threadsReadByUser,
  unlistedLaunchers,
  withListedLaunchers,
  type Launcher,
  type ScheduledTasksByEnvironment,
} from "./threadsReadByUser.logic";

const env = EnvironmentId.make("env");
const project = ProjectId.make("p");
const STARTED = "2026-11-28T10:00:00.000Z";
const ENDED = "2026-11-28T11:00:00.000Z";
const NOW = "2026-11-28T12:00:00.000Z";
const TOMORROW = "2026-11-29T00:00:00.000Z";

type Run = "completed" | "failed" | "running";

function botThread(
  id: string,
  fields: Partial<EnvironmentThreadShell> & { readonly run?: Run; readonly quiet?: boolean } = {},
): EnvironmentThreadShell {
  const { run = "completed", quiet, ...rest } = fields;
  const base = makeThreadFixture({ environmentId: env, id: ThreadId.make(id), title: id });
  return {
    ...base,
    projectId: project,
    createdAt: STARTED,
    source: {
      ...base.source,
      createdBy: "agent",
      creationSource: "mcp",
      ...(quiet === undefined ? {} : { latestRunQuiet: quiet }),
    },
    latestRun: {
      runId: RunId.make("r"),
      status: run,
      requestedAt: STARTED,
      startedAt: STARTED,
      completedAt: run === "running" ? null : ENDED,
      assistantMessageId: null,
    },
    ...rest,
  };
}

const scheduled = (fields?: Parameters<typeof botThread>[1]) =>
  botThread("thread:project:p:reminder", { title: "Reminder", ...fields });
const lane = (fields?: Parameters<typeof botThread>[1]) => botThread("mcp:launch:lane", fields);

const NO_TASKS: ScheduledTasksByEnvironment = new Map([[env, []]]);

/** What the list makes of the first thread: hidden, a plain row, or a row that needs the user. */
function shown(
  threads: readonly [EnvironmentThreadShell, ...EnvironmentThreadShell[]],
  options: {
    readonly sender?: LaneSender;
    readonly tasks?: ScheduledTasksByEnvironment;
    readonly readAt?: string;
    readonly launchers?: ReadonlyMap<string, Launcher>;
  } = {},
) {
  const [thread] = threads;
  const key = sidebarThreadKey(thread);
  const senders = new Map(options.sender === undefined ? [] : [[key, options.sender]]);
  const readByUser = threadsReadByUser(
    threads,
    senders,
    options.tasks ?? NO_TASKS,
    options.launchers,
  );
  const hidden = isInboxLane(thread, readByUser);
  const need = threadNeed({
    thread,
    asks: [],
    lastVisitedAt: options.readAt,
    lane: hidden,
    readByUser: readByUser.has(key),
    now: NOW,
  });
  return need?.kind ?? (hidden ? "hidden" : "listed");
}

describe("threadsReadByUser", () => {
  it("lists what a schedule opened once its run ended, unread until read, and keeps it", () => {
    expect(shown([scheduled()])).toBe("reply");
    expect(shown([scheduled()], { readAt: NOW })).toBe("listed");
    expect(shown([scheduled({ run: "failed" })], { readAt: NOW })).toBe("failed");
    expect(shown([scheduled({ run: "running" })])).toBe("hidden");
    expect(shown([scheduled({ quiet: true })])).toBe("hidden");
    // A pull request it goes on watching doesn't hold the report back.
    const link = { host: "github.com", repository: "o/r", number: 7, snapshot: { state: "open" } };
    const watching = scheduled({
      pullRequests: [{ ...link, watch: { startedAt: STARTED } } as never],
      pendingBackgroundTasks: [
        { taskId: "pull-request-watch:github.com/o/r#7", kind: "monitor", awaited: true },
      ],
    });
    expect(shown([watching])).toBe("reply");
  });

  it("needs nobody for a scheduled thread that settled itself or is snoozed", () => {
    expect(shown([scheduled({ settledOverride: "settled" })])).toBe("listed");
    expect(shown([scheduled({ snoozedAt: ENDED, snoozedUntil: TOMORROW })])).toBe("listed");
  });

  it("hides a Silent task's threads, and any until the machine's tasks are known", () => {
    const task = {
      threadId: null,
      threadMode: "new_thread" as const,
      projectId: project,
      title: "Reminder",
      prompt: "Check.\n\n[t3-delivery: silent]",
    };
    const thread = scheduled();
    const tasks = (fields: Partial<Omit<typeof task, "threadId">> & { threadId?: ThreadId }) =>
      new Map([[env, [{ ...task, ...fields }]]]) as unknown as ScheduledTasksByEnvironment;
    expect(shown([thread], { tasks: tasks({}) })).toBe("hidden");
    expect(shown([thread], { tasks: tasks({ title: "Other", threadId: thread.id }) })).toBe(
      "hidden",
    );
    expect(shown([thread], { tasks: tasks({ title: "Other" }) })).toBe("reply");
    expect(shown([thread], { tasks: tasks({ prompt: "Check." }) })).toBe("reply");
    expect(shown([thread], { tasks: new Map() })).toBe("hidden");
    // Another task runs in the thread too, and what it says is for the user.
    const both = [task, { ...task, title: "Digest", threadId: thread.id, prompt: "Report." }];
    expect(
      shown([thread], {
        tasks: new Map([[env, both]]) as unknown as ScheduledTasksByEnvironment,
      }),
    ).toBe("reply");
  });

  it("takes a schedule the user set up as one, and what its thread launched as a report", () => {
    const base = scheduled();
    const own = { ...base, source: { ...base.source, createdBy: "user", creationSource: "web" } };
    const digest = own as EnvironmentThreadShell;
    expect(shown([digest])).toBe("reply");
    expect(shown([lane(), digest], { sender: digest.id })).toBe("reply");
  });

  it("finds out what a launcher the server left out was, and hides its lane until then", () => {
    const gone = ThreadId.make("mcp:launch:gone");
    const key = sidebarThreadKey({ environmentId: env, id: gone });
    const senders = new Map([[sidebarThreadKey(lane()), gone]]);
    const asked = (thread: EnvironmentThreadShell) => [...unlistedLaunchers([thread], senders)];
    expect(asked(lane())).toEqual([[env, [gone]]]);
    expect(asked(lane({ run: "running" }))).toEqual([]);
    expect(asked(lane({ worktreePath: "/tmp/lane" }))).toEqual([]);
    expect(asked(lane({ settledOverride: "settled" }))).toEqual([]);

    const titled = (title: string) =>
      shown([lane()], { sender: gone, launchers: new Map([[key, { title, written: undefined }]]) });
    expect(shown([lane()], { sender: gone })).toBe("hidden");
    expect(titled("Desk · scheduled jobs")).toBe("reply");
    expect(titled("Desk · main")).toBe("hidden");
  });

  it("takes a schedule's thread that is no longer listed for one the user works in or doesn't once read", () => {
    const digest = scheduled();
    const key = sidebarThreadKey(digest);
    const senders = new Map([[sidebarThreadKey(lane()), digest.id]]);
    expect([...unlistedLaunchers([lane()], senders)]).toEqual([[env, [digest.id]]]);
    const from = (written: boolean) =>
      shown([lane()], {
        sender: digest.id,
        launchers: new Map([[key, { title: digest.title, written }]]),
      });
    expect(shown([lane()], { sender: digest.id })).toBe("hidden");
    expect(from(false)).toBe("reply");
    expect(from(true)).toBe("hidden");
  });

  it("keeps a report listed when its launcher is archived", () => {
    const jobs = botThread("mcp:launch:jobs", { title: "Desk · scheduled jobs" });
    const senders = new Map([[sidebarThreadKey(lane()), jobs.id]]);
    const seen = withListedLaunchers(new Map(), [lane(), jobs], senders);
    expect(withListedLaunchers(seen, [lane()], senders)).toBe(seen);
    expect([...unlistedLaunchers([lane()], senders, seen)]).toEqual([]);
    expect(shown([lane()], { sender: jobs.id, launchers: seen })).toBe("reply");
  });

  it("lists what a jobs thread launched, but not a builder's lane or an ordinary thread's", () => {
    const jobs = botThread("mcp:launch:jobs", { title: "Desk · scheduled jobs" });
    const area = botThread("mcp:launch:area", { title: "Desk · automations (mail)" });
    const desk = botThread("mcp:launch:desk", { title: "Desk · main" });
    const from = (launcher: EnvironmentThreadShell, fields?: Parameters<typeof lane>[0]) =>
      shown([lane(fields), launcher], { sender: launcher.id });
    expect(from(jobs)).toBe("reply");
    expect(from(area)).toBe("reply");
    expect(from(scheduled())).toBe("reply");
    expect(from(jobs, { run: "running" })).toBe("hidden");
    expect(from(jobs, { worktreePath: "/tmp/lane" })).toBe("hidden");
    expect(from(desk)).toBe("hidden");
    expect(from(desk, { run: "failed" })).toBe("hidden");
    // The user works in it, so it reads its lanes.
    expect(from(scheduled({ latestUserAuthoredMessageAt: ENDED }))).toBe("hidden");
  });

  it("leaves a jobs thread's reports in the list when it settles, not its builders' lanes", () => {
    const jobs = botThread("mcp:launch:jobs", { title: "Desk · scheduled jobs" });
    const builder = botThread("mcp:launch:builder", { worktreePath: "/tmp/lane" });
    const keyOf = sidebarThreadKey;
    const edges = new Map([lane(), builder].map((thread) => [keyOf(thread), keyOf(jobs)]));
    expect([...launchersThatRead(edges, [jobs, lane(), builder]).keys()]).toEqual([keyOf(builder)]);
  });

  it("lists what a script started, never before its first message is read", () => {
    expect(shown([lane()], { sender: SENT_BY_SCRIPT })).toBe("reply");
    expect(shown([lane({ worktreePath: "/tmp/lane" })], { sender: SENT_BY_SCRIPT })).toBe("hidden");
    expect(shown([lane()])).toBe("hidden");
    // Its first message came from another machine, or it has none.
    expect(shown([lane()], { sender: null })).toBe("hidden");
  });
});
