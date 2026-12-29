import { describe, expect, it } from "vite-plus/test";

import { askExplainPrompt, shrinkAsks } from "./askChat.logic";
import { askPanelModel, NEW_ASK_PANEL, unsentPicks } from "./askPanel.logic";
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

  it("sends no answer still being written, and keeps one whose question changed", () => {
    const pick = { answer: "No", choice: 1, done: true, question: ship!.question };
    const words = { answer: "Hold until", choice: null, done: false, question: name!.question };
    const state = { ...NEW_ASK_PANEL, picks: { "ship\nm1": pick, "name\nm1": words } };
    const model = askPanelModel([ship!, name!], state);
    expect(model.answers.map(({ ask }) => ask.id)).toEqual(["ship"]);
    expect(model.left).toBe(1);
    expect(unsentPicks([ship!, name!], state, undefined, new Map())).toEqual([]);
    const changed = [{ ...name!, messageId: "m3" }];
    expect(unsentPicks(changed, state, new Set(["ship\nm1"]), new Map())).toEqual([
      { ...words, version: "name\nm1" },
    ]);
    expect(askPanelModel(changed, state)).toMatchObject({ answers: [], left: 1 });
    // One the conversation holds arrived, though its send seemed to fail.
    const arrived = new Map([["ship\nm1", { state: "answered", answer: "No" } as const]]);
    expect(unsentPicks([name!], state, undefined, arrived)).toEqual([]);
  });

  it("explains a question with its reason and choices, and no marker", () => {
    const prompt = askExplainPrompt(ship!);
    expect(prompt).toMatch(/\n\nShip \*it\*\?\nBoth reviews are clean\.\n\n1\. Yes\n2\. No$/u);
    expect(prompt).not.toContain("<!--");
  });
});
