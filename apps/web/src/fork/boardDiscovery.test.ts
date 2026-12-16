import { describe, expect, it } from "vite-plus/test";

import type { BoardData, BoardDesk, BoardItem } from "./boardData";
import {
  deskFilterLabel,
  environmentBoardSource,
  keepsLegacySource,
  legacySourceEnvironment,
  mergeBoards,
  orderEnvironments,
  parseBoardDeclaration,
  resolveBoardLinkDesk,
} from "./boardDiscovery";
import { resolveBoardAnswerTarget, threadLinkDestination } from "./boardAnswer.logic";
import { boardForEnvironment, findBoardItem } from "./board.logic";
import { formatBoardItemLink, matchComposerBoardItems } from "./boardLinks";

const WORK = "env-work";
const BOTS = "env-bots";

function item(id: string, overrides: Partial<BoardItem> = {}): BoardItem {
  return {
    id,
    type: "do",
    ask: `Ask ${id}`,
    when: "now",
    startsAt: null,
    unblocks: [],
    banner: null,
    path: `/x/open/${id}.md`,
    body: "",
    checked: null,
    rank: 0,
    reach: 0,
    domain: null,
    labels: [],
    summary: "",
    options: [],
    thread: null,
    details: null,
    folds: [],
    status: null,
    ...overrides,
  };
}

function desk(slug: string, items: BoardItem[], overrides: Partial<BoardDesk> = {}): BoardDesk {
  return {
    name: slug,
    slug,
    items,
    rows: [],
    today: [],
    errors: [],
    domains: [],
    labels: [],
    thread: null,
    ...overrides,
  };
}

const data = (built: string, ...desks: BoardDesk[]): BoardData => ({ built, desks });

describe("parseBoardDeclaration", () => {
  it("reads a list of absolute folders, each once, trimming data.json and slashes", () => {
    expect(
      parseBoardDeclaration(
        JSON.stringify({
          version: 1,
          boards: [
            { folder: "/Users/me/hub/.board" },
            { folder: "/Users/me/hub/.board/" },
            { folder: "/home/me/bots/.board/data.json" },
          ],
        }),
      ),
    ).toEqual(["/Users/me/hub/.board", "/home/me/bots/.board"]);
  });

  it("accepts a single folder and ignores relative, empty or malformed entries", () => {
    expect(parseBoardDeclaration('{"folder":"/srv/board"}')).toEqual(["/srv/board"]);
    expect(
      parseBoardDeclaration(
        JSON.stringify({ boards: [{ folder: "relative/.board" }, { folder: "/" }, 3, null, {}] }),
      ),
    ).toEqual([]);
    expect(parseBoardDeclaration("not json")).toEqual([]);
    expect(parseBoardDeclaration("[]")).toEqual([]);
  });
});

describe("mergeBoards", () => {
  const work = {
    source: environmentBoardSource(WORK, "/Users/me/hub/.board"),
    environmentId: WORK,
    environmentLabel: "MR MacBook Pro K17",
    data: data("2026-12-16T07:00:00-06:00", desk("work", [item("cardData")])),
  };
  const bots = {
    source: environmentBoardSource(BOTS, "/home/me/bots/.board"),
    environmentId: BOTS,
    environmentLabel: "bots",
    data: data(
      "2026-12-16T07:30:00-06:00",
      desk("personal", [item("dentist")]),
      desk("work", [item("cardData"), item("homeFix")]),
    ),
  };

  it("tags each desk with its machine and source, keeping board order", () => {
    const merged = mergeBoards([work, bots], WORK)!;
    expect(merged.built).toBe("2026-12-16T07:30:00-06:00");
    expect(merged.desks.map((entry) => [entry.slug, entry.environmentId, entry.source])).toEqual([
      ["work", WORK, work.source],
      ["personal@bots", BOTS, bots.source],
      ["work@bots", BOTS, bots.source],
    ]);
  });

  it("names another machine's desks after it, keeping the slug its board links use", () => {
    const merged = mergeBoards([work, bots], WORK)!;
    expect(merged.desks[1]).toMatchObject({ slug: "personal@bots", name: "personal" });
    expect(merged.desks[2]).toMatchObject({
      slug: "work@bots",
      sourceSlug: "work",
      name: "work · bots",
    });
    expect(findBoardItem(merged, "work/cardData")?.desk.environmentId).toBe(WORK);
    expect(findBoardItem(merged, "work@bots/cardData")?.desk.environmentId).toBe(BOTS);
    // A third machine with the same label still gets a unique slug.
    const again = mergeBoards([work, bots, { ...bots, source: "s3", environmentId: "e3" }], WORK)!;
    expect(again.desks.map((entry) => entry.slug)).toContain("work@bots-2");
  });

  it("keeps each desk's key when another machine connects or drops out", () => {
    const keys = (boards: Parameters<typeof mergeBoards>[0]) =>
      mergeBoards(boards, WORK)!.desks.map((entry) => entry.slug);
    expect(keys([bots])).toEqual(keys([work, bots]).slice(1));
    expect(findBoardItem(mergeBoards([bots], WORK), "work/cardData")).toBeNull();
    expect(keys([work])).toEqual(["work"]);
  });

  it("is null with nothing loaded", () => {
    expect(mergeBoards([], WORK)).toBeNull();
  });
});

describe("resolveBoardLinkDesk", () => {
  const mac = {
    source: "a",
    environmentId: WORK,
    environmentLabel: "Mac",
    data: data("", desk("work", [item("cardData"), item("onlyWork")])),
  };
  const bots = {
    source: "b",
    environmentId: BOTS,
    environmentLabel: "bots",
    data: data("", desk("work", [item("cardData")]), desk("personal", [item("dentist")])),
  };
  const merged = mergeBoards([mac, bots], WORK);

  it("finds the desk on the machine the link was written on when slugs collide", () => {
    const target = { deskSlug: "work", itemId: "cardData" };
    expect(resolveBoardLinkDesk(merged, target, BOTS)?.slug).toBe("work@bots");
    expect(resolveBoardLinkDesk(merged, target, WORK)?.slug).toBe("work");
    expect(resolveBoardLinkDesk(merged, target, null)?.slug).toBe("work");
  });

  it("stays on the link's machine when its item is gone there or the machine isn't loaded", () => {
    expect(resolveBoardLinkDesk(merged, { deskSlug: "work", itemId: "onlyWork" }, BOTS)?.slug).toBe(
      "work@bots",
    );
    const botsOnly = mergeBoards([bots], WORK);
    expect(
      resolveBoardLinkDesk(botsOnly, { deskSlug: "work", itemId: "cardData" }, WORK),
    ).toBeNull();
  });

  it("looks elsewhere only when the link's machine has no such desk and one desk holds the item", () => {
    expect(
      resolveBoardLinkDesk(merged, { deskSlug: "personal", itemId: "dentist" }, WORK)?.slug,
    ).toBe("personal@bots");
    expect(resolveBoardLinkDesk(merged, { deskSlug: "personal", itemId: "x" }, WORK)).toBeNull();
    expect(resolveBoardLinkDesk(merged, { deskSlug: "personal", itemId: "x" }, null)?.slug).toBe(
      "personal@bots",
    );
    expect(resolveBoardLinkDesk(merged, { deskSlug: "nobody", itemId: "x" }, WORK)).toBeNull();
    expect(resolveBoardLinkDesk(null, { deskSlug: "work", itemId: "x" }, WORK)).toBeNull();
  });

  it("writes composer links with the slug the desk's own board uses", () => {
    const renamed = merged!.desks.find((entry) => entry.slug === "work@bots")!;
    const [mention] = matchComposerBoardItems({ data: merged, deskSlug: renamed.slug, query: "" });
    expect(mention?.linkText).toBe(formatBoardItemLink("work", renamed.items[0]!));
  });
});

describe("legacy source fallback", () => {
  const legacy = environmentBoardSource(WORK, "/Users/me/hub/.board");

  it("reads its environment from a folder source or the project's environment", () => {
    expect(legacySourceEnvironment(legacy, null)).toBe(WORK);
    expect(legacySourceEnvironment(".board/data.json", BOTS)).toBe(BOTS);
    expect(legacySourceEnvironment(".board/data.json", null)).toBeNull();
  });

  it("keeps a client's saved source only while its connected machine declares nothing", () => {
    const base = { legacy, legacyEnvironment: WORK, readable: [WORK, BOTS] };
    expect(keepsLegacySource({ ...base, declaring: new Set([BOTS]) })).toBe(true);
    expect(keepsLegacySource({ ...base, declaring: new Set([WORK]) })).toBe(false);
    expect(keepsLegacySource({ ...base, readable: [BOTS], declaring: new Set() })).toBe(false);
    expect(keepsLegacySource({ ...base, legacy: null, declaring: new Set() })).toBe(false);
  });
});

describe("machines", () => {
  it("orders the primary environment first, then by label", () => {
    const environments = [
      { environmentId: BOTS, label: "bots" },
      { environmentId: "z", label: "Alpha" },
      { environmentId: WORK, label: "MR MacBook Pro K17" },
    ];
    expect(orderEnvironments(environments, WORK).map((entry) => entry.environmentId)).toEqual([
      WORK,
      "z",
      BOTS,
    ]);
  });

  it("adds the machine to a desk's filter label once desks span machines", () => {
    const labels = new Map([
      [WORK, "Mac"],
      [BOTS, "bots"],
    ]);
    const workDesk = desk("work", [], { environmentId: WORK });
    const botsDesk = desk("personal", [], { name: "Helper", environmentId: BOTS });
    expect(deskFilterLabel(botsDesk, [workDesk, botsDesk], labels)).toBe("Helper · bots");
    expect(deskFilterLabel(botsDesk, [botsDesk], labels)).toBe("Helper");
    const renamed = desk("work@bots", [], {
      name: "work · bots",
      sourceSlug: "work",
      environmentId: BOTS,
    });
    expect(deskFilterLabel(renamed, [workDesk, renamed], labels)).toBe("work · bots");
    const unshared = desk("personal@bots", [], {
      name: "personal",
      sourceSlug: "personal",
      environmentId: BOTS,
    });
    expect(deskFilterLabel(unshared, [workDesk, unshared], labels)).toBe("personal · bots");
  });

  it("filters the merged Board to one machine by where each desk was read", () => {
    const merged = mergeBoards(
      [
        {
          source: "a",
          environmentId: WORK,
          environmentLabel: "Mac",
          // The desk thread link names no machine the filter could use.
          data: data("", desk("work", [item("cardData")], { rows: [], thread: null })),
        },
        {
          source: "b",
          environmentId: BOTS,
          environmentLabel: "bots",
          data: data("", desk("personal", [item("dentist")])),
        },
      ],
      WORK,
    );
    expect(boardForEnvironment(merged, BOTS, [], undefined)?.desks.map((d) => d.slug)).toEqual([
      "personal@bots",
    ]);
    expect(boardForEnvironment(merged, WORK, [], undefined)?.desks.map((d) => d.slug)).toEqual([
      "work",
    ]);
  });
});

describe("answer routing across machines", () => {
  it("sends an answer to the item's own machine's thread from the merged Board", () => {
    const thread = `t3-thread://v2/${BOTS}/mcp:launch:abc`;
    const merged = mergeBoards(
      [
        {
          source: "a",
          environmentId: WORK,
          environmentLabel: "Mac",
          data: data(
            "",
            desk("work", [item("cardData")], { thread: `t3-thread://v2/${WORK}/main` }),
          ),
        },
        {
          source: "b",
          environmentId: BOTS,
          environmentLabel: "bots",
          data: data("", desk("eagle-eye", [item("handoff", { thread })], { thread })),
        },
      ],
      WORK,
    );
    const row = findBoardItem(merged, "eagle-eye@bots/handoff")!;
    expect(
      resolveBoardAnswerTarget({
        override: null,
        itemThread: row.item.thread,
        deskThread: row.desk.thread,
        deskLiveThread: null,
        fallback: null,
      }),
    ).toEqual(threadLinkDestination(thread));
    expect(threadLinkDestination(thread)).toMatchObject({ kind: "thread", environmentId: BOTS });
  });
});
