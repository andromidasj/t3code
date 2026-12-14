import { plainBoardText } from "./board.logic";
import { similarity, type Embed } from "./boardEmbeddings";
import { workCell, type BoardNode, type BoardGraph } from "./boardMap";

function clean(text: string) {
  return plainBoardText(text)
    .replace(/https?:\/\/\S+|\b[A-Z]+-\d+\b|#\d+|\b[a-f\d]{7,}\b|\b\d+\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function passages(node: BoardNode) {
  const item = node.item?.item;
  return [
    ...(item ? [item.ask, item.summary] : []),
    ...node.work.map((row) => workCell(row, "what", "what for", "title")),
  ]
    .map((s) => plainBoardText(s).trim().slice(0, 320))
    .filter(Boolean);
}

function terms(text: string) {
  return new Set(text.toLowerCase().match(/[\p{L}]{3,}/gu));
}

function deferred(text: string, title: string) {
  const later =
    /\b(?:after|post[- ]|beyond|unrelated to|not (?:part of|needed for|for)|outside (?:of )?)\s*(?:the )?([\p{L} -]{1,50})/giu;
  const goal = terms(title);
  for (const match of text.matchAll(later)) {
    if ([...terms(match[1] ?? "")].slice(0, 4).some((t) => goal.has(t))) return true;
  }
  return false;
}

export function workIndex(graph: BoardGraph, embed: Embed) {
  const index = new Map<
    string,
    { text: string; words: Set<string>; passages: { text: string; vector: Float32Array }[] }
  >();
  const frequencies = new Map<string, Map<string, number>>();
  for (const node of graph.values()) {
    if (node.goal || node.work.some((row) => /milestone/i.test(row.section))) continue;
    const parts = passages(node);
    if (!parts.length) continue;
    const text = clean(parts.join(" "));
    const words = terms(text);
    const counts = frequencies.get(node.desk.slug) ?? new Map<string, number>();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    frequencies.set(node.desk.slug, counts);
    index.set(node.key, {
      text,
      words,
      passages: parts.map((text) => ({ text, vector: embed(clean(text)) })),
    });
  }
  return { index, embed, frequencies };
}

export type MatchIndex = ReturnType<typeof workIndex>;

export function relatedWork(graph: BoardGraph, target: BoardNode, model: MatchIndex) {
  const goal = target.goal;
  const results = new Map<string, { reason: string; excerpt: string }>();
  if (!goal || goal.local?.auto === false) return results;
  const { index, embed } = model;
  const deskWords = terms(target.desk.name);
  const title = clean(goal.title)
    .split(" ")
    .filter((t) => !deskWords.has(t.toLowerCase()))
    .join(" ");
  const hints = [title, ...goal.scope.split(/[,;\n]/)]
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
  if (!hints.length) return results;

  const subjects = hints.map((hint) => ({ hint, vector: embed(hint), seed: false }));
  for (const key of target.before) {
    const ref = graph.get(key);
    if (!ref || ref.goal || goal.support.get(key)?.source === "match") continue;
    const phrase = clean(passages(ref)[0] ?? "")
      .split(/[:.!?]/)[0]
      ?.trim();
    if (phrase && phrase.length >= 6)
      subjects.push({ hint: phrase.slice(0, 96), vector: embed(phrase.slice(0, 96)), seed: true });
  }
  const counts = model.frequencies.get(target.desk.slug);
  const topics = subjects.map((subject) => ({
    ...subject,
    words: [...terms(subject.hint)].filter(
      (word) =>
        word.length >= 4 &&
        (!subject.seed ||
          (counts?.get(word) ?? 0) <=
            Math.max(2, (target.desk.rows.length + target.desk.items.length) * 0.12)),
    ),
  }));
  const ignored = new Set([...goal.excluded, ...(goal.local?.excluded ?? [])]);
  const domain = goal.domain;
  for (const [key, entry] of index) {
    const node = graph.get(key);
    if (
      !node ||
      node.desk.slug !== target.desk.slug ||
      ignored.has(node.id) ||
      target.before.has(key)
    )
      continue;
    if (
      domain &&
      node.item?.item.domain !== domain &&
      !node.work.some((row) => row.domain === domain)
    )
      continue;
    if (deferred(entry.text, title)) continue;
    let best = 0;
    for (const { hint, vector, seed, words } of topics) {
      const common = words.some((word) => entry.words.has(word));
      // A matching term helps with product names. Purely semantic matches need stronger evidence.
      const threshold = seed ? (common ? 0.39 : 0.56) : common ? 0.35 : 0.46;
      for (const passage of entry.passages) {
        const score = similarity(vector, passage.vector);
        if (score > best && score >= threshold + (node.item?.item.when === "later" ? 0.05 : 0)) {
          best = score;
          results.set(key, { reason: hint, excerpt: passage.text });
        }
      }
    }
  }
  return results;
}
