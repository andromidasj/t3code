import type { BoardData, BoardDesk } from "./boardData";
import { boardFilePrefix, parseBoardFile } from "./boardSource";

/**
 * Where an environment declares its Board: a file in the server account's home, read through
 * the stock server's file read (which expands `~/`). bot-desk's board.py writes it on every
 * build, so a machine that builds a Board shows it to every client connected to it.
 */
export const BOARD_DECLARATION_PATH = "~/.t3/board.json";

/** The absolute Board folders a declaration names, in its order, each once. */
export function parseBoardDeclaration(text: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  const entries = Array.isArray(record.boards) ? record.boards : [record];
  const folders = entries.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const folder = (entry as Record<string, unknown>).folder;
    if (typeof folder !== "string") return [];
    const trimmed = folder.trim().replace(/\/(?:data\.json)?$/, "");
    return trimmed.startsWith("/") && trimmed.length > 1 ? [trimmed] : [];
  });
  return [...new Set(folders)];
}

/** The Board source while the first look at the environments is still out. */
export const BOARD_DISCOVERING = "t3-board-discovery:";

export const environmentBoardSource = (environmentId: string, folder: string) =>
  `${boardFilePrefix}${environmentId}${folder}`;

/** A Board as one environment loaded it, before the merge. */
export interface LoadedBoard {
  readonly source: string;
  readonly environmentId: string | null;
  readonly environmentLabel: string;
  readonly data: BoardData;
}

const labelSlug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "machine";

/**
 * Every loaded Board as one, each desk tagged with its environment and source. Desks from a
 * non-primary environment get `<slug>@<machine>`, so item keys never depend on what else is
 * loaded; `sourceSlug` keeps the slug their own board and `t3-board://` links use.
 */
export function mergeBoards(
  boards: readonly LoadedBoard[],
  primary: string | null,
): BoardData | null {
  if (boards.length === 0) return null;
  const all = boards.flatMap((board) => board.data.desks.map((desk) => desk.slug));
  const shared = new Set(all.filter((slug, index) => all.indexOf(slug) !== index));
  const taken = new Set<string>();
  const desks: BoardDesk[] = [];
  let built = "";
  for (const board of boards) {
    if (board.data.built > built) built = board.data.built;
    const local = board.environmentId === primary;
    for (const desk of board.data.desks) {
      const base = local ? desk.slug : `${desk.slug}@${labelSlug(board.environmentLabel)}`;
      let slug = base;
      for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
      taken.add(slug);
      desks.push({
        ...desk,
        slug,
        name:
          !local && shared.has(desk.slug) ? `${desk.name} · ${board.environmentLabel}` : desk.name,
        sourceSlug: desk.slug,
        environmentId: board.environmentId,
        source: board.source,
      });
    }
  }
  return { built, desks };
}

/** The slug a desk's own board and its bots' links use. */
export const deskSourceSlug = (desk: Pick<BoardDesk, "slug" | "sourceSlug">) =>
  desk.sourceSlug ?? desk.slug;

/**
 * The merged desk a `t3-board://<desk>/<id>` link means. With the environment the link was
 * written on: that machine's desk of that name, even when its item is gone; another machine's
 * only when the link's machine has a Board without that desk and exactly one desk holds the
 * item; none when the link's machine has no Board loaded.
 */
export function resolveBoardLinkDesk(
  data: BoardData | null,
  target: { readonly deskSlug: string; readonly itemId: string },
  environmentId: string | null | undefined,
): BoardDesk | null {
  if (data === null) return null;
  const named = data.desks.filter((desk) => deskSourceSlug(desk) === target.deskSlug);
  const holding = named.filter((desk) => desk.items.some((item) => item.id === target.itemId));
  if (!environmentId) return holding[0] ?? named[0] ?? null;
  const own = named.find((desk) => desk.environmentId === environmentId);
  if (own) return own;
  const loaded = data.desks.some((desk) => desk.environmentId === environmentId);
  return loaded && holding.length === 1 ? holding[0]! : null;
}

/** The environment a legacy per-client source reads from, or null for a URL or path. */
export function legacySourceEnvironment(source: string, projectEnvironment: string | null) {
  return parseBoardFile(source)?.environmentId ?? projectEnvironment;
}

/**
 * Today's per-client setting, kept only so a client whose machine declares nothing yet isn't
 * left blank: used when its environment is connected and declares no Board.
 */
export function keepsLegacySource(input: {
  readonly legacy: string | null;
  readonly legacyEnvironment: string | null;
  readonly readable: readonly string[];
  readonly declaring: ReadonlySet<string>;
}): boolean {
  const { legacy, legacyEnvironment } = input;
  if (legacy === null || legacyEnvironment === null) return false;
  return input.readable.includes(legacyEnvironment) && !input.declaring.has(legacyEnvironment);
}

/** Connected environments, the primary one first, then by label. */
export function orderEnvironments<
  E extends { readonly environmentId: string; readonly label: string },
>(environments: readonly E[], primary: string | null): E[] {
  return [...environments].sort(
    (a, b) =>
      Number(b.environmentId === primary) - Number(a.environmentId === primary) ||
      a.label.localeCompare(b.label),
  );
}

/** A desk's name in the bot filter, with its machine once the desks span more than one. */
export function deskFilterLabel(
  desk: Pick<BoardDesk, "name" | "slug" | "sourceSlug" | "environmentId">,
  desks: ReadonlyArray<Pick<BoardDesk, "slug" | "sourceSlug" | "environmentId">>,
  labels: ReadonlyMap<string, string>,
): string {
  const machines = new Set(desks.map((entry) => entry.environmentId ?? null));
  const label = desk.environmentId ? labels.get(desk.environmentId) : undefined;
  const sourceSlug = deskSourceSlug(desk);
  // mergeBoards already named a renamed desk that shares its slug after its machine.
  const named =
    desk.slug !== sourceSlug &&
    desks.some((entry) => entry !== desk && deskSourceSlug(entry) === sourceSlug);
  if (machines.size < 2 || label === undefined || named) return desk.name;
  return `${desk.name} · ${label}`;
}
