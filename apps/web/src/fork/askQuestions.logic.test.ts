import { describe, expect, it } from "vite-plus/test";

import { splitAskQuestions } from "./askQuestions.logic";

const lines = (...text: ReadonlyArray<string>) => text.join("\n");

describe("splitAskQuestions", () => {
  it("takes the section out from between other headings, each entry with its time", () => {
    const { details, questions } = splitAskQuestions(
      lines(
        "The plan.",
        "## Costs",
        "$40.",
        "## Your questions",
        '### What are "certificates" in this setting? · Dec 21, 10:22 PM',
        "A Secretary's Certificate:",
        "",
        "- a short statement",
        "### Who signs?",
        "The Secretary.",
        "",
        "## Risks",
        "None.",
      ),
    );
    expect(details).toBe(lines("The plan.", "## Costs", "$40.", "## Risks", "None."));
    expect(questions).toEqual([
      {
        question: 'What are "certificates" in this setting?',
        at: "Dec 21, 10:22 PM",
        answer: lines("A Secretary's Certificate:", "", "- a short statement"),
      },
      { question: "Who signs?", at: "", answer: "The Secretary." },
    ]);
  });

  it("splits off only a last part that reads as a time", () => {
    const heading = (text: string) => {
      const [entry] = splitAskQuestions(
        lines("## Your questions", `### ${text}`, "Yes."),
      ).questions;
      return [entry?.question, entry?.at];
    };
    expect(heading("Is it Ops · Money · 10:24 PM")).toEqual(["Is it Ops · Money", "10:24 PM"]);
    expect(heading("Is it Ops · Money 2?")).toEqual(["Is it Ops · Money 2?", ""]);
    expect(heading("Is it Ops · May")).toEqual(["Is it Ops · May", ""]);
    expect(heading("Why? · 2026-12-21 22:24")).toEqual(["Why?", "2026-12-21 22:24"]);
  });

  it("reads headings inside code fences as the answer's text", () => {
    const code = lines("````md", "### not a question", "```", "## not a heading", "````", "Done.");
    const { details, questions } = splitAskQuestions(
      lines("```", "## Your questions", "```", "## Your questions", "### How?", code),
    );
    expect(details).toBe(lines("```", "## Your questions", "```"));
    expect(questions).toEqual([{ question: "How?", at: "", answer: code }]);
  });

  it("leaves a section that reads any other way in the details", () => {
    for (const section of [
      lines("## Your questions", "Some of them:", "### Who?", "Ana."),
      lines("## Your questions", "Nothing yet."),
      lines("## Your questions", "### Who?", "## Next", "Go."),
      "Your questions are welcome.",
    ]) {
      expect(splitAskQuestions(section)).toEqual({ details: section, questions: [] });
    }
  });
});
