import type { Element, Root } from "hast";

import { markdownTree } from "~/markdown/wordsHast";

import { askDetails, splitAskQuestions } from "./askQuestions.logic";
import type { BoardItem, BoardItemPart } from "./boardData";

/** What a returned ask's badge says about how it changed since the user wrote. */
type AskChangeBadge = "steps" | "rewritten" | "title" | "shortened" | { count: number };

/** Null for an ask that reads the same, or whose desk doesn't say. */
export function askChangeBadge(item: Pick<BoardItem, "type" | "changes">): AskChangeBadge | null {
  const { changes } = item;
  if (changes === undefined || changes.state === "same") return null;
  if (changes.state === "new") return item.type === "do" ? "steps" : "rewritten";
  const count = changes.parts.reduce(
    (sum, part) => sum + (part.new ? part.count : 0),
    changes.summaryNew ? 1 : 0,
  );
  return count > 0 ? { count } : changes.askNew ? "title" : "shortened";
}

const isBlank = (node: Root["children"][number]) =>
  node.type === "comment" || (node.type === "text" && node.value.trim() === "");

/** An element's content as text. A list item reads the same whether or not blank lines space its list. */
function written(node: Root["children"][number], inItem = false): string {
  if (node.type === "text") return node.value.trim() === "" ? " " : node.value;
  if (node.type !== "element") return "";
  const item = node.tagName === "li";
  const content = node.children
    .filter((child) => !item || !isBlank(child))
    .map((child) => written(child, item))
    .join("");
  if (inItem && node.tagName === "p") return content.trim();
  const { dataSourcepos: _, ...properties } = node.properties;
  return `<${node.tagName} ${JSON.stringify(properties)}>${item ? content.trim() : content}</>`;
}

/** The blocks Markdown renders as, a list as its items with their numbers. */
function renderedBlocks(markdown: string): string[] {
  return markdownTree(markdown, { math: true }).children.flatMap((node) => {
    if (isBlank(node)) return [];
    if (node.type !== "element" || (node.tagName !== "ul" && node.tagName !== "ol")) {
      return [written(node)];
    }
    const start = Number(node.properties.start ?? 1);
    return node.children
      .filter((child): child is Element => child.type === "element")
      .map((item, index) => `${node.tagName === "ol" ? start + index : "-"} ${written(item)}`);
  });
}

/**
 * The details as the parts their desk marked, without their Your questions section, to render one
 * by one. Null to render them whole: nothing is new, the parts aren't these details, or Markdown
 * ties two of them together (a link's definition, an HTML block, a list numbered 1. throughout).
 */
export function askDetailParts(
  item: Pick<BoardItem, "details" | "body" | "changes">,
): ReadonlyArray<BoardItemPart> | null {
  const { changes } = item;
  if (changes?.state !== "some" || !changes.parts.some((part) => part.new)) return null;
  const joined = changes.parts.map((part) => part.text).join("");
  if (joined.trim() !== askDetails(item).trim()) return null;
  const { details } = splitAskQuestions(joined);
  let from = 0;
  while (from < details.length && details[from] === joined[from]) from += 1;
  // The section and what follows it can open alike ("## "), and the cut goes between lines.
  if (from < details.length) from = joined.lastIndexOf("\n", from - 1) + 1;
  const to = from + joined.length - details.length;
  if (joined.slice(0, from) + joined.slice(to) !== details) return null;
  let at = 0;
  const parts = changes.parts.flatMap((part): BoardItemPart[] => {
    const cut = (index: number) => Math.min(Math.max(index - at, 0), part.text.length);
    const text = part.text.slice(0, cut(from)) + part.text.slice(cut(to));
    at += part.text.length;
    return text.trim() === "" ? [] : [{ ...part, text }];
  });
  // A link to a heading looks for it in its own block of Markdown.
  if (!parts.some((part) => part.new) || details.includes("](#")) return null;
  const whole = renderedBlocks(details);
  const split = parts.flatMap((part) => renderedBlocks(part.text));
  return whole.length === split.length && whole.every((block, index) => block === split[index])
    ? parts
    : null;
}
