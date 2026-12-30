import { describe, expect, it } from "vite-plus/test";

import { askExplainPrompt, shrinkAsks } from "./askChat.logic";
import {
  askPanelModel,
  askSendPlan,
  goesOnFrom,
  isCommand,
  NEW_ASK_PANEL,
  unsentPicks,
  type AskPanelState,
} from "./askPanel.logic";
import { askAnswerMessage, askLogEntry, askOutcomes, openAsks } from "./threadAsks.logic";

const block = (id: string, question: string) =>
  `<!-- ask:${id} -->\n**${question}**\nBoth reviews are clean.\n1. Yes (recommended)\n2. No\n<!-- /ask -->`;
const TEXT = `Two things are left.\n\n${block("ship", "Ship *it*?")}\n\n${block("name", "Rename it?")}\n\nThanks!`;
const entry = (messageId: string, role: "user" | "assistant", text: string) =>
  askLogEntry({ messageId, role, text, at: 1, fromUser: role === "user" });

const asked = entry("m1", "assistant", TEXT);
const [ship, name] = openAsks([asked]);
const answered = entry("m2", "user", askAnswerMessage([{ ask: name!, answer: "No" }]));

describe("asks in the chat", () => {
  const shrink = (panelOpen: boolean, messageId = "m1") =>
    shrinkAsks({
      text: TEXT,
      messageId,
      outcomes: askOutcomes([asked, answered]),
      panelOpen,
    });

  it("shows an open ask as its question while the panel has it, an answered one with its answer", () => {
    expect(shrink(true)).toBe(
      "Two things are left.\n\n- **Ship \\*it\\*?**\n- **Rename it?** ✓ No\n\nThanks!",
    );
    const folded = shrink(false)!;
    expect(folded).toContain(block("ship", "Ship *it*?"));
    expect(folded).toContain("**Rename it?** ✓ No");
    // Another thread's copy of the message, such as a side chat's, keeps all its text.
    expect(shrink(true, "copy")).toBeNull();
  });

  it("counts words as an answer as they are written, never to a changed question", () => {
    const pick = { answer: "No", choice: 1, question: ship!.question };
    const words = { text: "Hold until", question: name!.question };
    const state = {
      ...NEW_ASK_PANEL,
      picks: { "ship\nm1": pick },
      words: { "name\nm1": words },
      writing: new Set(["name\nm1"]),
    };
    const model = askPanelModel([ship!, name!], state);
    expect(model.answers.map(({ answer }) => answer)).toEqual(["No", "Hold until"]);
    expect(model.left).toBe(0);
    // Wherever the panel is, the label and every key read the same answers.
    const unpicked = askPanelModel([ship!, name!], { ...state, picks: {}, opened: "ship\nm1" });
    expect(unpicked.answers.map(({ answer }) => answer)).toEqual(["Hold until"]);
    expect(goesOnFrom(unpicked.rows, unpicked.rows[1]!)).toBe(true);
    expect(goesOnFrom(model.rows, model.rows[1]!)).toBe(false);
    const skipped = { ...state, skipped: new Set(["name\nm1"]) };
    expect(askPanelModel([ship!, name!], skipped).answers.map(({ answer }) => answer)).toEqual([
      "No",
    ]);
    // With every one settled on and none opened, as after a reload, one is still there to change.
    const settled = {
      ...state,
      picks: { "ship\nm1": pick, "name\nm1": pick },
      writing: new Set<string>(),
    };
    expect(askPanelModel([ship!, name!], settled)).toMatchObject({ left: 0, current: 0 });
    expect(unsentPicks([ship!, name!], state, undefined, new Map())).toEqual([]);
    const changed = [{ ...name!, messageId: "m3" }];
    expect(unsentPicks(changed, state, new Set(["ship\nm1"]), new Map())).toEqual([
      {
        version: "name\nm1",
        part: "words",
        question: name!.question,
        answer: "Hold until",
        files: 0,
      },
    ]);
    expect(askPanelModel(changed, state)).toMatchObject({ answers: [], left: 1 });
    // One the conversation holds arrived, though its send seemed to fail.
    const arrived = new Map([
      ["ship\nm1", { state: "answered", answer: "No", messageId: "m2" } as const],
    ]);
    const tried = { "ship\nm1": { messageId: "m2", choice: "No", words: "", files: [] } };
    expect(unsentPicks([name!], { ...state, tried }, undefined, arrived)).toEqual([]);
    // Nor is one gone from as far back as the conversation is read, once sent.
    expect(unsentPicks([name!], { ...state, tried }, undefined, new Map())).toEqual([]);
    // The same answer from another device doesn't hide this one.
    expect(unsentPicks([name!], state, undefined, arrived)).toHaveLength(1);
    // Nor do words whose field was closed go without a trace when their question does.
    const closed = { ...state, picks: {}, writing: new Set<string>() };
    expect(unsentPicks([], closed, undefined, new Map())).toMatchObject([{ answer: "Hold until" }]);
  });

  it("plans what Send takes: everything filled in, but a command alone", () => {
    const pick = { answer: "No", choice: 1, question: ship!.question };
    const one = askPanelModel([ship!, name!], { ...NEW_ASK_PANEL, picks: { "ship\nm1": pick } });
    const none = askPanelModel([ship!, name!]);
    expect(askSendPlan(one, { message: true, command: false })).toEqual({
      answers: 1,
      message: true,
      staysOpen: 1,
      alone: false,
    });
    expect(askSendPlan(none, { message: true, command: true })).toMatchObject({
      answers: 0,
      staysOpen: 2,
      alone: false,
    });
    expect(askSendPlan(one, { message: true, command: true })).toMatchObject({
      answers: 0,
      staysOpen: 2,
      alone: true,
    });
    const texts = ["/compact", " /side why?", "/tmp/notes is full", "/ or not", "and/or"];
    expect(texts.map(isCommand)).toEqual([true, true, false, false, false]);
  });

  it("gives back a choice and the words kept beside it, and files put in place of sent ones", () => {
    const version = "ship\nm1";
    const state = {
      ...NEW_ASK_PANEL,
      picks: { [version]: { answer: "No", choice: 1, question: ship!.question } },
      words: { [version]: { text: "Wait for QA", question: ship!.question } },
    };
    expect(unsentPicks([], state, undefined, new Map(), () => ["a"])).toMatchObject([
      { part: "choice", answer: "No", files: 0 },
      { part: "words", answer: "Wait for QA", files: 1 },
    ]);
    // Once the choice went out and arrived, neither is news; words changed since are.
    const taken = new Map([
      [version, { state: "answered", answer: "No", messageId: "m2" } as const],
    ]);
    const draft = { messageId: "m2", choice: "No", words: "Wait for QA", files: ["a"] };
    const out = { ...state, tried: { [version]: draft } };
    expect(unsentPicks([], out, undefined, taken, () => ["a"])).toEqual([]);
    expect(unsentPicks([], out, undefined, taken, () => ["b"])).toMatchObject([{ part: "words" }]);
    const arrived = new Map([
      [version, { state: "answered", answer: null, messageId: "m2" } as const],
    ]);
    const files = {
      ...NEW_ASK_PANEL,
      picks: { [version]: { answer: "", choice: null, question: ship!.question } },
      tried: { [version]: { messageId: "m2", choice: null, words: "", files: ["a"] } },
    };
    expect(unsentPicks([], files, undefined, arrived, () => ["a"])).toEqual([]);
    expect(unsentPicks([], files, undefined, arrived, () => ["b"])).toMatchObject([{ files: 1 }]);
  });

  it("lets an open field's words or files, no longer a choice picked before, be the answer", () => {
    const version = "ship\nm1";
    const picks = { [version]: { answer: "No", choice: 1, question: ship!.question } };
    const open = { ...NEW_ASK_PANEL, picks, writing: new Set([version]) };
    const answers = (state: AskPanelState, files = 0) =>
      askPanelModel([ship!], state, () => ["a", "b"].slice(0, files)).answers.map(
        ({ answer }) => answer,
      );
    expect(answers(open)).toEqual(["No"]);
    expect(answers(open, 1)).toEqual([""]);
    // Back to the choices: what was attached stays aside, and the choice stands again.
    expect(answers({ ...open, writing: new Set() }, 1)).toEqual(["No"]);
    const settled = { [version]: { answer: "", choice: null, question: ship!.question } };
    expect(answers({ ...open, picks: settled }, 1)).toEqual([""]);
    expect(answers({ ...open, picks: settled })).toEqual([]);
  });

  it("names the files of each answer, beside a marker its bot still reads", () => {
    const text = askAnswerMessage([
      { ask: ship!, answer: "", files: ["image.png (file 1)"] },
      { ask: name!, answer: "No" },
    ]);
    expect(text).toContain("Attached: image.png (file 1)\n\n**Rename it?**\nNo <!--");
    const outcomes = askOutcomes([asked, entry("m2", "user", text)]);
    expect(outcomes.get("ship\nm1")).toMatchObject({ answer: "(see attached)" });
    expect(openAsks([asked, entry("m2", "user", text)])).toEqual([]);
  });

  it("explains a question with its reason and choices, and no marker", () => {
    const prompt = askExplainPrompt(ship!);
    expect(prompt).toMatch(/\n\nShip \*it\*\?\nBoth reviews are clean\.\n\n1\. Yes\n2\. No$/u);
    expect(prompt).not.toContain("<!--");
  });
});
