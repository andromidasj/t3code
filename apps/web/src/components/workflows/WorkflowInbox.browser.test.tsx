import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Cause from "effect/Cause";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  WorkflowRequestError,
  type WorkflowQuestion,
  type WorkflowRun,
} from "@t3tools/contracts/workflow";
import { describe, expect, it, vi } from "vite-plus/test";
import { page as browserPage, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";

import { render } from "../../../test/render";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { WorkflowInbox } from "./WorkflowInbox";

const environmentId = EnvironmentId.make("laptop");
// Fork: decisions outlive the page, so each test asks at its own time.
let round = 0;
const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 0, minute, round)).toISOString();
const run = (runId: string, title: string): WorkflowRun => ({
  runId,
  workflow: "issue-triage",
  version: 1,
  title,
  status: "waiting",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: at(0),
  updatedAt: at(0),
  endedAt: null,
});
const question = (runId: string, minute: number): WorkflowQuestion => ({
  runId,
  name: "triage",
  request: { title: `${runId}: bug or intended?`, choices: ["Bug", "Intended"] },
  askedAt: at(minute),
  thread: null,
});

const state = vi.hoisted(() => ({
  live: { query: "live" },
  snapshot: { workflows: [], runs: [], questions: [] } as {
    workflows: ReadonlyArray<unknown>;
    runs: ReadonlyArray<unknown>;
    questions: ReadonlyArray<unknown>;
  },
  /** Runs the list leaves out, as the server reads one on its own. */
  unlisted: {} as Record<string, { run: unknown; questions: ReadonlyArray<unknown> }>,
  /** Set when reading a run on its own fails other than with the server's answer. */
  lookupError: null as string | null,
  commands: [] as Array<unknown>,
  fail: null as string | null,
  references: {} as Record<string, ReadonlyArray<unknown>>,
  // What the live subscription says once an answer lands.
  onAnswer: null as (() => void) | null,
  // Holds the answer's reply until it settles, as on a slow connection.
  reply: null as Promise<void> | null,
  // Fork: what the run shows became of an answer.
  fate: null as Promise<"used" | "unused" | "unsure"> | null,
}));
const canOperate = Atom.make(true);

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      workflowsLive: (() => state.live) as never,
      workflowRun: ((target: { readonly input: { readonly runId: string } }) =>
        target.input) as never,
      answerWorkflowQuestion: {
        ...actual.serverEnvironment.answerWorkflowQuestion,
        permissionAtom: () => canOperate,
      },
    },
  };
});
// Fork: reads a real run back after an answer, which the doubles above have none of.
vi.mock(import("../../fork/workflowAnswerCheck"), async (original) => ({
  ...(await original()),
  useCheckWorkflowAnswer: () => () => state.fate ?? Promise.resolve("used" as const),
}));
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((request: unknown) => {
    const answered = (data: unknown) => ({ data, error: null, isPending: false, refresh: vi.fn() });
    if (request === null) return answered(null);
    if (request === state.live) return answered(state.snapshot);
    const runId = (request as { runId?: string }).runId ?? "";
    if (state.snapshot.runs.some((listed) => (listed as { runId?: string }).runId === runId)) {
      return answered({ run: null, steps: [], references: state.references[runId] ?? [] });
    }
    // A run the list leaves out is read on its own; the server has no run a stale link names.
    const unlisted = state.unlisted[runId];
    if (unlisted !== undefined) {
      return answered({ ...unlisted, steps: [], references: state.references[runId] ?? [] });
    }
    const message = `Workflow run ${runId} was not found.`;
    return {
      data: null,
      error: state.lookupError ?? message,
      failure:
        state.lookupError === null ? new WorkflowRequestError({ message }) : new Error("offline"),
      isPending: false,
      refresh: vi.fn(),
    };
  }) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => (value: { readonly input: unknown }) => {
    state.commands.push(value.input);
    if (state.fail === null) state.onAnswer?.();
    const result =
      state.fail === null
        ? AsyncResult.success(undefined)
        : AsyncResult.failure(Cause.fail(new WorkflowRequestError({ message: state.fail })));
    return (state.reply ?? Promise.resolve()).then(() => result);
  }) as never,
}));
// Doubles for the Issues and Pull requests pages' own views: no tracker is read or written.
vi.mock("../issue/IssueDetailPanel", () => ({
  IssueDetailPanel: ({ reference }: { readonly reference: { scope: string; key: string } }) => (
    <div>
      <p>{`Issue view ${reference.scope}#${reference.key}`}</p>
      <button type="button">Close issue</button>
    </div>
  ),
}));
vi.mock("../pullRequest/PullRequestDetailPanel", () => ({
  PullRequestDetailPanel: ({
    reference,
  }: {
    readonly reference: { repository: string; number: number };
  }) => (
    <div>
      <p>{`Pull request view ${reference.repository}#${reference.number}`}</p>
      {/* The real view keeps its composer mounted as a non-modal popup. */}
      <div role="dialog" aria-label="Pull request composer" />
    </div>
  ),
}));
vi.mock("./WorkflowThreadPane", () => ({
  default: () => null,
  WorkflowThreadTabLabel: () => "Agent",
  useOpenThreadPage: () => vi.fn(),
}));
vi.mock(import("../../state/peerLinks"), async (original) => ({
  ...(await original()),
  useLinkedEnvironments: (() => new Map()) as never,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironmentLabel: ((id: EnvironmentId | null) =>
    id === environmentId ? "Laptop" : null) as never,
}));
// The run detail is the Runs view's own; here only where it shows and how it comes back matters.
vi.mock(import("./WorkflowRunFeed"), async (original) => ({
  ...(await original()),
  WorkflowRunFeed: (({
    node,
    onDecide,
    context,
    referencesAfter,
  }: {
    readonly node: { readonly run: { readonly title: string } };
    readonly onDecide?: () => void;
    readonly context?: React.ReactNode;
    readonly referencesAfter?: React.ReactNode;
  }) => (
    <div>
      {context}
      <p>{`Run detail ${node.run.title}`}</p>
      {referencesAfter}
      <button type="button" onClick={() => onDecide?.()}>
        Go to decision
      </button>
    </div>
  )) as never,
}));
vi.mock("../ChatMarkdown", () => ({
  default: ({ text }: { readonly text: string }) => <div>{text}</div>,
}));

async function desktop() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  await browserPage.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => browserPage.viewport(width, height) };
}

const selectedRow = () => document.querySelector("[role=option][aria-selected=true]")?.textContent;

/** Fresh mock state for each test, before it sets its own. */
function setup() {
  state.unlisted = {};
  state.lookupError = null;
  state.commands = [];
  state.fail = null;
  state.references = {};
  state.onAnswer = null;
  state.reply = null;
  state.fate = null;
  round += 1;
}

describe("WorkflowInbox", () => {
  it("answers only on confirm, stays put on failure, moves on by key only, and ends clear", async () => {
    setup();
    await using _ = await desktop();
    state.snapshot = {
      workflows: [],
      runs: [run("a", "#1 Crash"), run("b", "#2 Slow"), run("c", "#3 Typo")],
      questions: [question("a", 1), question("b", 2), question("c", 3)],
    };
    state.commands = [];
    state.fail = "This question is no longer open";
    await using screen = await render(
      <WorkflowInbox
        environmentId={environmentId}
        scope="needs-you"
        selectedRunId={null}
        runOpen={false}
        onOpenRunDetail={vi.fn()}
        onCloseRunDetail={vi.fn()}
        onOpenRun={vi.fn()}
        shownTab={null}
        onOpenReference={vi.fn()}
        onCloseLinked={vi.fn()}
        onOpenThread={vi.fn()}
        onOpenDefinitions={vi.fn()}
      />,
    );
    await expect.element(screen.getByText("a: bug or intended?")).toBeVisible();

    // A number arms the choice; nothing is sent until Enter.
    await userEvent.keyboard("1");
    expect(state.commands).toEqual([]);
    await expect.element(screen.getByText("Answer Bug? Press", { exact: false })).toBeVisible();

    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByText("This question is no longer open", { exact: false }))
      .toBeVisible();
    expect(selectedRow()).toContain("#1 Crash");

    state.fail = null;
    await userEvent.keyboard("1");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText("b: bug or intended?")).toBeVisible();
    // The answered row keeps its place, showing what was said.
    expect(document.querySelector("[role=option]")?.textContent).toContain("Bug");

    // A click stays on the question it answered, so a second one can't answer the next.
    await screen.getByRole("button", { name: /Intended/ }).dblClick();
    await expect.element(screen.getByText("Answered Intended", { exact: false })).toBeVisible();
    await expect.element(screen.getByText("b: bug or intended?")).toBeVisible();
    await userEvent.keyboard("j");
    await expect.element(screen.getByText("c: bug or intended?")).toBeVisible();
    await userEvent.keyboard("1");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText("Queue clear.")).toBeVisible();
    expect(state.commands).toEqual([
      { runId: "a", name: "triage", choice: "Bug" },
      { runId: "a", name: "triage", choice: "Bug" },
      { runId: "b", name: "triage", choice: "Intended" },
      { runId: "c", name: "triage", choice: "Bug" },
    ]);
  });

  // Fork: a run's next question can release what its last one merged.
  it("in All runs, a double-click answers one question and the run's next waits for j", async () => {
    setup();
    await using _ = await desktop();
    const first = question("a", 1);
    const second = {
      ...question("a", 2),
      name: "release",
      request: { title: "Release it?", choices: ["Bug", "Intended"] },
    };
    state.snapshot = { workflows: [], runs: [run("a", "#1 Crash")], questions: [first] };
    const inbox = () => (
      <WorkflowInbox
        environmentId={environmentId}
        scope="all"
        selectedRunId={null}
        runOpen={false}
        onOpenRunDetail={vi.fn()}
        onCloseRunDetail={vi.fn()}
        onOpenRun={vi.fn()}
        shownTab={null}
        onOpenReference={vi.fn()}
        onCloseLinked={vi.fn()}
        onOpenThread={vi.fn()}
        onOpenDefinitions={vi.fn()}
      />
    );
    await using screen = await render(inbox());
    state.onAnswer = () => {
      state.snapshot = {
        ...state.snapshot,
        questions: [second],
      };
      void screen.rerender(inbox());
    };
    await screen.getByRole("button", { name: /Bug/ }).dblClick();
    await expect.element(screen.getByText("Answered Bug", { exact: false })).toBeVisible();
    await expect.element(screen.getByText("a: bug or intended?")).toBeVisible();
    expect(state.commands).toEqual([{ runId: "a", name: "triage", choice: "Bug" }]);
    await userEvent.keyboard("j");
    await expect.element(screen.getByText("Release it?")).toBeVisible();
    await screen.getByRole("button", { name: /Bug/ }).click();
    await expect.poll(() => state.commands.length).toBe(2);
    expect(state.commands[1]).toEqual({ runId: "a", name: "release", choice: "Bug" });
  });

  it("Enter after a number that only scrolled answers nothing, from the list or a focused choice", async () => {
    setup();
    await using _ = await desktop();
    await browserPage.viewport(1280, 420);
    const asked = question("a", 1);
    const choiceDetails = Array.from({ length: 9 }, (_, index) => ({
      value: `Berth ${index + 1}`,
      description: "It has room for the ferry at low tide. ".repeat(6),
    }));
    state.snapshot = {
      workflows: [],
      runs: [run("a", "#1 Crash")],
      questions: [
        {
          ...asked,
          request: {
            title: "a: bug or intended?",
            choices: choiceDetails.map(({ value }) => value),
            choiceDetails,
          },
        },
      ],
    };
    await using screen = await render(
      <div style={{ height: 420, display: "flex" }}>
        <WorkflowInbox
          environmentId={environmentId}
          scope="needs-you"
          selectedRunId={null}
          runOpen={false}
          onOpenRunDetail={vi.fn()}
          onCloseRunDetail={vi.fn()}
          onOpenRun={vi.fn()}
          shownTab={null}
          onOpenReference={vi.fn()}
          onCloseLinked={vi.fn()}
          onOpenThread={vi.fn()}
          onOpenDefinitions={vi.fn()}
        />
      </div>,
    );
    const choice = (place: number) =>
      screen.container.querySelector<HTMLElement>(`[data-workflow-choice="${place}"]`)!;
    await expect.element(screen.getByText("a: bug or intended?")).toBeVisible();

    await screen.getByRole("option").click();
    choice(1).scrollIntoView();
    await userEvent.keyboard("1");
    expect(choice(1).getAttribute("aria-pressed")).toBe("true");
    await userEvent.keyboard("9{Enter}");
    expect(state.commands).toEqual([]);

    choice(1).focus();
    choice(1).scrollIntoView();
    await userEvent.keyboard("9{Enter}");
    expect(state.commands).toEqual([]);
    await userEvent.keyboard("9{Enter}");
    await expect.poll(() => state.commands.length).toBe(1);
    expect(state.commands[0]).toMatchObject({ choice: "Berth 9" });
  });

  it("holds an unconfirmed choice across a remount, and keeps it when the run used another", async () => {
    setup();
    await using _ = await desktop();
    const asked = question("a", 1);
    state.snapshot = { workflows: [], runs: [run("a", "#1 Crash")], questions: [asked] };
    // The request got no reply, so the run is what says whether it arrived.
    const { promise: fate, resolve } = Promise.withResolvers<"unused">();
    state.fate = fate;
    const inbox = () => (
      <WorkflowInbox
        environmentId={environmentId}
        scope="needs-you"
        selectedRunId={null}
        runOpen={false}
        onOpenRunDetail={vi.fn()}
        onCloseRunDetail={vi.fn()}
        onOpenRun={vi.fn()}
        shownTab={null}
        onOpenReference={vi.fn()}
        onCloseLinked={vi.fn()}
        onOpenThread={vi.fn()}
        onOpenDefinitions={vi.fn()}
      />
    );
    {
      await using first = await render(inbox());
      await first.getByRole("textbox", { name: /Reason for/ }).fill("Seen twice");
      await first.getByRole("button", { name: /Bug/ }).click();
      await expect.element(first.getByRole("option").getByText("Bug")).toBeVisible();
      expect(document.querySelector("[role=option] .line-through")).toBeNull();
    }
    await using screen = await render(inbox());
    await screen.getByRole("option").click();
    await expect
      .element(screen.getByText("Waiting for the run to take it", { exact: false }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: /Reason for/ }))
      .not.toBeInTheDocument();

    state.snapshot = { ...state.snapshot, questions: [] };
    resolve("unused");
    const kept = screen.getByRole("list", { name: "Kept answers" });
    await expect.element(kept.getByText(/^Not used/)).toBeVisible();
    await expect.element(kept.getByText("Seen twice", { exact: false })).toBeVisible();
    expect(state.commands).toEqual([
      { runId: "a", name: "triage", choice: "Bug", reason: "Seen twice" },
    ]);
  });

  it("moves with J on a non-Latin layout unless a shortcut is configured on the key", async () => {
    setup();
    await using _ = await desktop();
    state.snapshot = {
      workflows: [],
      runs: [run("a", "#1 Crash"), run("b", "#2 Slow")],
      questions: [question("a", 1), question("b", 2)],
    };
    await using screen = await render(
      <WorkflowInbox
        environmentId={environmentId}
        scope="needs-you"
        selectedRunId={null}
        runOpen={false}
        onOpenRunDetail={vi.fn()}
        onCloseRunDetail={vi.fn()}
        onOpenRun={vi.fn()}
        shownTab={null}
        onOpenReference={vi.fn()}
        onCloseLinked={vi.fn()}
        onOpenThread={vi.fn()}
        onOpenDefinitions={vi.fn()}
      />,
    );
    await expect.element(screen.getByText("a: bug or intended?")).toBeVisible();
    const press = (key: string, code: string) => {
      const event = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event.defaultPrevented;
    };

    // The J and K keys on a Russian layout.
    expect(press("о", "KeyJ")).toBe(true);
    await expect.element(screen.getByText("b: bug or intended?")).toBeVisible();
    expect(press("л", "KeyK")).toBe(true);
    await expect.element(screen.getByText("a: bug or intended?")).toBeVisible();
    // Caps Lock types another character, which is not the list's key.
    expect(press("О", "KeyJ")).toBe(false);

    const keybindings = compileResolvedKeybindingsConfig([{ key: "j", command: "thread.jump.1" }]);
    const get = appAtomRegistry.get.bind(appAtomRegistry);
    using _keybindings = vi
      .spyOn(appAtomRegistry, "get")
      .mockImplementation(((atom: Parameters<typeof get>[0]) =>
        atom === primaryServerKeybindingsAtom ? keybindings : get(atom)) as typeof get);
    expect(press("о", "KeyJ")).toBe(false);
    expect(selectedRow()).toContain("#1 Crash");
  });
});
