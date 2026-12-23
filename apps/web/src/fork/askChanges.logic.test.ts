import { describe, expect, it } from "vite-plus/test";

import { askDetailParts } from "./askChanges.logic";

const marked = (
  texts: ReadonlyArray<string>,
  isNew: ReadonlyArray<number>,
  details = texts.join(""),
) =>
  askDetailParts({
    details,
    body: "",
    changes: {
      state: "some",
      before: { ask: "", summary: "", details: "" },
      askNew: false,
      summaryNew: false,
      parts: texts.map((text, index) => ({ text, new: isNew.includes(index), count: 1 })),
    },
  })?.map((part) => (part.new ? `+${part.text}` : part.text)) ?? null;

describe("askDetailParts", () => {
  it("keeps parts that render the same one by one", () => {
    for (const texts of [
      ["Times:\n\n1. Thursday\n", "2. Friday\n   - ring twice\n", "3. Monday"],
      // Blank lines between items space the whole list, not its parts.
      ["- a\n\n", "- b\n\n  still b\n\n", "- c\n\nAfter."],
      ["## Steps\n", "| a |\n|---|\n| b |\n\n", "```\n1. no\n```\n"],
    ]) {
      expect(marked(texts, [1])).toEqual([texts[0], `+${texts[1]}`, texts[2]]);
    }
  });

  it("gives up on parts that only read right together", () => {
    expect(marked(["See [it][1].\n\n", "[1]: https://example.com"], [0])).toBeNull();
    expect(marked(["<details>\n\n", "Inside.\n\n", "</details>"], [1])).toBeNull();
    expect(marked(["1. a\n", "1. b\n"], [1])).toBeNull();
    expect(marked(["## A\n\n", "Up to [A](#a)."], [1])).toBeNull();
    expect(marked(["One.\n\n", "Two."], [1], "One.\n\nThree.")).toBeNull();
    expect(marked(["One.\n\n", "Two."], [])).toBeNull();
  });

  it("leaves out the questions the ask shows in a section of their own", () => {
    const questions = "## Your questions\n\n### Why? · Dec 1, 9:00 AM\n\nBecause.\n\n";
    expect(marked(["One.\n\n", `Two.\n\n${questions}`, "## Next\n\nThree."], [1])).toEqual([
      "One.\n\n",
      "+Two.\n\n",
      "## Next\n\nThree.",
    ]);
    expect(marked(["One.\n\n", questions], [1])).toBeNull();
  });
});
