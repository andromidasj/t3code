import type { Element as HastElement } from "hast";
import { createContext } from "react";
import { setComposerInlineTokenExtension } from "@t3tools/client-runtime/composer-editor/mentions";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { hastPlainTextDeep } from "~/components/chat/markdownHast.logic";
import type { FileSurfaceOwner } from "~/rightPanelStore";

import { collectBareArtifactLinkUris } from "./artifactLinks";
import {
  boardItemKey,
  findBoardItem,
  parseBoardItemKey,
  plainBoardText,
  rankBoardItems,
} from "./board.logic";
import type { BoardData, BoardDataSnapshot, BoardDesk, BoardItem } from "./boardData";
import { matchTier } from "./composerProjectMentions";
import { deskSourceSlug, resolveBoardLinkDesk } from "./boardDiscovery";

/**
 * `[ask](t3-board://<desk>/<item id>)`: how bots (see bot-desk's BOARD.md) and the composer's `$`
 * menu point at an open Board item. Alone in its paragraph it renders as the item's card.
 */
const BOARD_LINK_PREFIX = "t3-board://";

export interface BoardLinkTarget {
  readonly deskSlug: string;
  readonly itemId: string;
}

export function parseBoardLinkHref(href: string): BoardLinkTarget | null {
  if (!href.startsWith(BOARD_LINK_PREFIX)) return null;
  const parts = href.slice(BOARD_LINK_PREFIX.length).split("/");
  if (parts.length !== 2) return null;
  try {
    const [deskSlug = "", itemId = ""] = parts.map(decodeURIComponent);
    return deskSlug === "" || itemId === "" ? null : { deskSlug, itemId };
  } catch {
    return null;
  }
}

// Parentheses too, or a Markdown link would end at the first `)` in an id.
const encodeSegment = (value: string) =>
  encodeURIComponent(value).replaceAll("(", "%28").replaceAll(")", "%29");

export const formatBoardLinkHref = (target: BoardLinkTarget) =>
  `${BOARD_LINK_PREFIX}${encodeSegment(target.deskSlug)}/${encodeSegment(target.itemId)}`;

export const boardLinkItemKey = (target: BoardLinkTarget) =>
  boardItemKey(target.deskSlug, target.itemId);

/** The merged Board's key for a link written on `environmentId`, or null when no desk matches. */
export function boardLinkKey(
  data: BoardData | null,
  target: BoardLinkTarget,
  environmentId: string | null | undefined,
): string | null {
  const desk = resolveBoardLinkDesk(data, target, environmentId);
  return desk === null ? null : boardItemKey(desk.slug, target.itemId);
}

/**
 * An ask a way into the Inbox names before the Board may be read: a link as written (its desk
 * and item) on the machine `environmentId` names, or, with no machine, a merged Board key or a
 * link from no known machine.
 */
export interface BoardAskRef {
  readonly key: string;
  readonly environmentId: string | null;
}

/**
 * The merged Board's key for `ref`, once the Boards that could hold it have answered (undefined
 * until then); null when none does. A link keeps to its own machine's desk, never another
 * machine's desk of the same name.
 */
export function resolveBoardAsk(
  board: Pick<BoardDataSnapshot, "data" | "unanswered">,
  ref: BoardAskRef,
): string | null | undefined {
  const settled =
    ref.environmentId === null
      ? board.unanswered.length === 0
      : !board.unanswered.includes(ref.environmentId);
  if (!settled) return undefined;
  if (ref.environmentId === null && findBoardItem(board.data, ref.key) !== null) return ref.key;
  const target = parseBoardItemKey(ref.key);
  return target === null ? null : boardLinkKey(board.data, target, ref.environmentId);
}

/** An item a link in one of its desk's asks names, open or done, or none for a dead link. */
export type AskItemLink =
  | { readonly kind: "open" | "done"; readonly itemId: string }
  | { readonly kind: "missing" };

// board.py desks link an open item as `<id>-<slug>.md` and a done one as `done/<id>-<slug>.md`,
// relative to the desk's open/ folder.
const ASK_ITEM_LINK = /^(?:\.\/)?(done\/)?([^/\\:]+)\.md$/i;

/**
 * The desk's item a relative `.md` link in one of its asks names: by the open item's file name,
 * else by id (`<id>-<slug>.md` names `<id>`), in the list the link names first. Missing when no
 * item matches; null for any other link (a URL, an absolute or nested path).
 */
export function resolveAskItemLink(
  desk: Pick<BoardDesk, "items" | "done">,
  href: string,
): AskItemLink | null {
  let path: string;
  try {
    path = decodeURIComponent(href.split(/[?#]/, 1)[0] ?? "");
  } catch {
    return null;
  }
  const match = ASK_ITEM_LINK.exec(path);
  if (match === null) return null;
  const name = match[2] ?? "";
  const byId = (ids: ReadonlyArray<string>) =>
    ids
      .filter((id) => name === id || name.startsWith(`${id}-`))
      .toSorted((a, b) => b.length - a.length)[0];
  const open = () =>
    desk.items.find((item) => item.path.split(/[/\\]/).at(-1) === `${name}.md`)?.id ??
    byId(desk.items.map((item) => item.id));
  const done = () => byId(desk.done.map((item) => item.id));
  const openList = ["open", open] as const;
  const doneList = ["done", done] as const;
  for (const [kind, find] of match[1] === undefined ? [openList, doneList] : [doneList, openList]) {
    const itemId = find();
    if (itemId !== undefined) return { kind, itemId };
  }
  return { kind: "missing" };
}

/** The item an ask's relative link resolved to: its key on the ask's own desk, open or closed. */
export interface AskItemTarget {
  readonly key: string;
  readonly done: boolean;
}

// A link's destination, then an optional title in any of Markdown's three quotes.
const MARKDOWN_LINK =
  /(?<!!)\[([^[\]\n]*)\]\(<?([^()\s<>]+)>?((?:[ \t]+|\n[ \t]*)(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*\)/g;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const CLOSING_FENCE = /^ {0,3}(`+|~+)[ \t]*$/;
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const INDENTED = /^(?: {4}|\t)/;
const INLINE_CODE = /(`+)[\s\S]*?(?<!`)\1(?!`)/g;

type LinkRewrite = (
  whole: string,
  label: string,
  href: string,
  title: string | undefined,
) => string;

/**
 * `prose` with each Markdown link replaced by `rewrite`'s form of it. A label may hold inline
 * code; a link written inside a code span, or with code in its destination, stays as written.
 */
function rewriteLinksAroundInlineCode(prose: string, rewrite: LinkRewrite): string {
  const spans = [...prose.matchAll(INLINE_CODE)].map(
    (match) => [match.index, match.index + match[0].length] as const,
  );
  // Same length as `prose`, its code spans blanked, so a match's offsets read the original.
  let masked = prose;
  for (const [start, end] of spans) {
    masked =
      masked.slice(0, start) + prose.slice(start, end).replace(/[^\n]/g, "x") + masked.slice(end);
  }
  let result = "";
  let cursor = 0;
  for (const match of masked.matchAll(MARKDOWN_LINK)) {
    const start = match.index;
    const end = start + match[0].length;
    const labelEnd = start + 1 + (match[1] ?? "").length;
    if (spans.some(([from, to]) => from < end && to > labelEnd)) continue;
    result +=
      prose.slice(cursor, start) +
      rewrite(prose.slice(start, end), prose.slice(start + 1, labelEnd), match[2] ?? "", match[3]);
    cursor = end;
  }
  return result + prose.slice(cursor);
}

/**
 * `markdown` with its links rewritten by `rewrite` outside its code: fenced and indented code
 * blocks and inline code spans stay as written. An indented line under a list item continues the
 * item.
 */
function rewriteLinksOutsideCode(markdown: string, rewrite: LinkRewrite): string {
  const out: string[] = [];
  let prose: string[] = [];
  const flush = () => {
    if (prose.length > 0) out.push(rewriteLinksAroundInlineCode(prose.join("\n"), rewrite));
    prose = [];
  };
  let fence: string | null = null;
  let previousBlank = true;
  let inCode = false;
  let inList = false;
  for (const line of markdown.split("\n")) {
    if (fence !== null) {
      out.push(line);
      const close = CLOSING_FENCE.exec(line)?.[1];
      if (
        close !== undefined &&
        close.startsWith(fence) &&
        !close.includes(fence[0] === "`" ? "~" : "`")
      ) {
        fence = null;
      }
      continue;
    }
    const blank = line.trim() === "";
    const opened = FENCE.exec(line)?.[1];
    if (
      opened !== undefined ||
      (!blank && INDENTED.test(line) && !inList && (previousBlank || inCode))
    ) {
      flush();
      out.push(line);
      fence = opened ?? null;
      inCode = opened === undefined;
      previousBlank = false;
      continue;
    }
    if (!blank) {
      inCode = false;
      if (!INDENTED.test(line)) inList = LIST_ITEM.test(line);
    }
    prose.push(line);
    previousBlank = blank;
  }
  flush();
  return out.join("\n");
}

/**
 * An ask's Markdown with its links to its desk's items written as board links, each recorded in
 * `resolved` with the exact item it names on that desk, and links to items its desk doesn't have
 * left as their label, never a dead link. Code stays as written.
 */
export function rewriteAskItemLinks(
  markdown: string,
  desk: Pick<BoardDesk, "slug" | "items" | "done">,
  resolved: Map<string, AskItemTarget>,
): string {
  if (!markdown.includes(".md")) return markdown;
  return rewriteLinksOutsideCode(markdown, (whole, label, href, title) => {
    const link = resolveAskItemLink(desk, href);
    if (link === null) return whole;
    if (link.kind === "missing") return label;
    const target = { deskSlug: desk.slug, itemId: link.itemId };
    const boardHref = formatBoardLinkHref(target);
    resolved.set(boardHref, { key: boardLinkItemKey(target), done: link.kind === "done" });
    return `[${label}](${boardHref}${title ?? ""})`;
  });
}

/** A Markdown link to an item, labeled with its ask. */
export function formatBoardItemLink(deskSlug: string, item: Pick<BoardItem, "id" | "ask">): string {
  const label =
    plainBoardText(item.ask)
      .replace(/[[\]\\\r\n]/g, " ")
      .replace(/\s+/g, " ")
      .trim() || item.id;
  return `[${label}](${formatBoardLinkHref({ deskSlug, itemId: item.id })})`;
}

const BOARD_LINK = /(?<!!)\[([^[\]\n]{1,512})\]\((t3-board:\/\/[^\s)]+)\)/g;
const BARE_BOARD_URI = /t3-board:\/\/[^\s<>()[\]"'`]+/g;
const TRAILING_URI_PUNCTUATION = /[.,;:!?]+$/;

export interface BareBoardLinkMatch {
  readonly target: BoardLinkTarget;
  readonly href: string;
  readonly start: number;
  readonly end: number;
}

/** Bare `t3-board://<desk>/<id>` URIs in plain text, trimming trailing sentence punctuation. */
export function collectBareBoardLinkUris(text: string): BareBoardLinkMatch[] {
  if (!text.includes(BOARD_LINK_PREFIX)) return [];
  const matches: BareBoardLinkMatch[] = [];
  for (const match of text.matchAll(BARE_BOARD_URI)) {
    const raw = match[0];
    const href = raw.replace(TRAILING_URI_PUNCTUATION, "");
    const target = parseBoardLinkHref(href);
    if (target === null) continue;
    matches.push({ target, href, start: match.index, end: match.index + href.length });
  }
  return matches;
}

/** True when a HAST block holds a bare Board or artifact URI outside links and code spans. */
export function hastTextHasBoardLink(node: HastElement): boolean {
  return node.children.some((child) =>
    child.type === "text"
      ? collectBareBoardLinkUris(child.value).length > 0 ||
        collectBareArtifactLinkUris(child.value).length > 0
      : child.type === "element" &&
        child.tagName !== "code" &&
        child.tagName !== "a" &&
        hastTextHasBoardLink(child),
  );
}

/** A board link in composer text, shaped like the composer's file mention tokens. */
export interface BoardLinkToken {
  readonly type: "mention";
  /** The link's href; the label stays in `source`. */
  readonly value: string;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

export function collectBoardLinkTokens(text: string): BoardLinkToken[] {
  if (!text.includes(BOARD_LINK_PREFIX)) return [];
  return [...text.matchAll(BOARD_LINK)].flatMap((match) => {
    const href = match[2] ?? "";
    if (parseBoardLinkHref(href) === null) return [];
    return [
      {
        type: "mention" as const,
        value: href,
        source: match[0],
        start: match.index,
        end: match.index + match[0].length,
      },
    ];
  });
}

/** The composer's inline tokens with board links added; a link replaces anything it overlaps. */
function withBoardLinkTokens<T extends { readonly start: number; readonly end: number }>(
  text: string,
  tokens: ReadonlyArray<T>,
): ReadonlyArray<T | BoardLinkToken> {
  const links = collectBoardLinkTokens(text);
  if (links.length === 0) return tokens;
  return [
    ...tokens.filter((token) =>
      links.every((link) => token.end <= link.start || token.start >= link.end),
    ),
    ...links,
  ].sort((left, right) => left.start - right.start);
}

setComposerInlineTokenExtension("boardLinks", withBoardLinkTokens);

/** The label and target of a board link as the composer stores it, or null for anything else. */
export function parseBoardLinkSource(
  source: string,
): (BoardLinkTarget & { readonly label: string }) | null {
  const match = /^\[([^[\]\n]*)\]\((t3-board:\/\/[^\s)]+)\)$/.exec(source);
  const target = match === null ? null : parseBoardLinkHref(match[2] ?? "");
  return target === null ? null : { ...target, label: match?.[1]?.trim() || target.itemId };
}

/**
 * False around Markdown the Inbox shows beside an ask (a file it opened): a board link there stays
 * a link, as in the ask's own text, since an answering card would answer outside the Inbox of the
 * Space that lists the item.
 */
export const BoardItemCardsAllowed = createContext(true);

/**
 * The machine and folder of the file an ask opened, and a thread there to load media through,
 * around its rendered Markdown: everything done with a file it links happens there too, in tabs of
 * the same owner, with board links still links (InboxFileTab).
 */
export const InboxFileOwner = createContext<
  | { readonly owner: FileSurfaceOwner; readonly mediaThreadRef: ScopedThreadRef | undefined }
  | undefined
>(undefined);

/**
 * The board link a paragraph holds and nothing else, which renders as the item's card:
 * `[ask](t3-board://<desk>/<id>)`, inline code `` `t3-board://<desk>/<id>` ``, or a bare URI.
 */
export function standaloneBoardLink(
  node: HastElement | undefined,
): (BoardLinkTarget & { readonly label: string; readonly href: string }) | null {
  if (node === undefined) return null;
  const content = node.children.filter(
    (child) => !(child.type === "text" && child.value.trim() === ""),
  );
  const only = content.length === 1 ? content[0] : undefined;
  if (only === undefined) return null;
  if (only.type === "element" && only.tagName === "a") {
    const href = only.properties?.href;
    const target = typeof href === "string" ? parseBoardLinkHref(href) : null;
    if (target === null || typeof href !== "string") return null;
    const written = hastPlainTextDeep(only).trim();
    const label = written && parseBoardLinkHref(written) === null ? written : target.itemId;
    return { ...target, href, label };
  }
  const raw =
    only.type === "text"
      ? only.value.trim()
      : only.type === "element" &&
          only.tagName === "code" &&
          only.properties?.dataInlineCode != null
        ? hastPlainTextDeep(only).trim()
        : null;
  if (raw === null) return null;
  const target = parseBoardLinkHref(raw);
  return target === null ? null : { ...target, href: raw, label: target.itemId };
}

/** An open item in the composer's `$` menu. */
export interface ComposerBoardItemMention {
  readonly id: string;
  readonly type: "fork-board-item";
  readonly label: string;
  readonly description: string;
  /** What a pick inserts, without the trailing space. */
  readonly linkText: string;
}

const COMPOSER_BOARD_ITEM_LIMIT = 12;

/**
 * A desk's open items matching the `$` query by id or ask, best match first, in board order
 * within a match. Items a bot is already working on are left out.
 */
export function matchComposerBoardItems(input: {
  readonly data: BoardData | null;
  readonly deskSlug: string;
  readonly query: string;
  readonly limit?: number;
}): ComposerBoardItemMention[] {
  const query = input.query.trim().toLowerCase();
  const lists = rankBoardItems(input.data, input.deskSlug);
  const ranked = [...lists.ready, ...lists.notReady, ...lists.later].flatMap((row, order) => {
    const tiers = [matchTier(row.item.id, query), matchTier(plainBoardText(row.item.ask), query)];
    const found = tiers.filter((tier): tier is number => tier !== null);
    return found.length === 0 ? [] : [{ row, order, tier: Math.min(...found) }];
  });
  ranked.sort((a, b) => a.tier - b.tier || a.order - b.order);
  return ranked.slice(0, input.limit ?? COMPOSER_BOARD_ITEM_LIMIT).map(({ row }) => ({
    id: `fork-board-item:${row.key}`,
    type: "fork-board-item",
    label: row.item.id,
    description: plainBoardText(row.item.ask),
    linkText: formatBoardItemLink(deskSourceSlug(row.desk), row.item),
  }));
}
