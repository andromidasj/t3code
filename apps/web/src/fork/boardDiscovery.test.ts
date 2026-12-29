import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  __resetBoardDataForTests,
  boardSnapshot,
  boardsOld,
  loadBoards,
  seedResults,
  shareResult,
  type BoardData,
  type BoardDesk,
  type BoardItem,
  type BoardReads,
  type BoardScope,
  type EnvironmentBoards,
} from "./boardData";
import {
  BOARD_DISCOVERING,
  deskFilterLabel,
  environmentBoardSource,
  legacySourceEnvironment,
  mergeBoards,
  orderEnvironments,
  parseBoardDeclaration,
  resolveBoardLinkDesk,
} from "./boardDiscovery";
import { boardAskState, boardForEnvironment, findBoardItem } from "./board.logic";
import { formatBoardItemLink, matchComposerBoardItems, resolveBoardAsk } from "./boardLinks";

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
    done: [],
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
    expect(parseBoardDeclaration('{"version":1,"boards":[]}')).toEqual([]);
  });

  it("takes invalid JSON or a top level that isn't a declaration for unreadable (r2 #6)", () => {
    for (const text of [
      "not json",
      '{"version":1,"boards":[{"folder":"/srv/board"},]}',
      "[]",
      "null",
      "{}",
      '{"boards":{"folder":"/srv/board"}}',
    ]) {
      expect(parseBoardDeclaration(text)).toBe("unreadable");
    }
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
      ["personal@env-bots", BOTS, bots.source],
      ["work@env-bots", BOTS, bots.source],
    ]);
  });

  it("names another machine's desks after it, keeping the slug its board links use", () => {
    const merged = mergeBoards([work, bots], WORK)!;
    expect(merged.desks[1]).toMatchObject({ slug: "personal@env-bots", name: "personal" });
    expect(merged.desks[2]).toMatchObject({
      slug: "work@env-bots",
      sourceSlug: "work",
      name: "work · bots",
    });
    expect(findBoardItem(merged, "work/cardData")?.desk.environmentId).toBe(WORK);
    expect(findBoardItem(merged, "work@env-bots/cardData")?.desk.environmentId).toBe(BOTS);
  });

  it("keeps each desk's key when another machine connects or drops out", () => {
    const keys = (boards: Parameters<typeof mergeBoards>[0]) =>
      mergeBoards(boards, WORK)!.desks.map((entry) => entry.slug);
    expect(keys([bots])).toEqual(keys([work, bots]).slice(1));
    expect(findBoardItem(mergeBoards([bots], WORK), "work/cardData")).toBeNull();
    expect(keys([work])).toEqual(["work"]);
    // Two other machines with the same label keep their own keys when either drops out.
    const spare = { ...bots, source: "s3", environmentId: "env-spare" };
    expect(keys([spare])).toEqual(keys([work, bots, spare]).slice(3));
    expect(keys([work, bots])).toEqual(keys([work, bots, spare]).slice(0, 3));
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
    expect(resolveBoardLinkDesk(merged, target, BOTS)?.slug).toBe("work@env-bots");
    expect(resolveBoardLinkDesk(merged, target, WORK)?.slug).toBe("work");
    expect(resolveBoardLinkDesk(merged, target, null)?.slug).toBe("work");
  });

  it("stays on the link's machine when its item or desk is gone there or it isn't loaded", () => {
    expect(resolveBoardLinkDesk(merged, { deskSlug: "work", itemId: "onlyWork" }, BOTS)?.slug).toBe(
      "work@env-bots",
    );
    const botsOnly = mergeBoards([bots], WORK);
    expect(
      resolveBoardLinkDesk(botsOnly, { deskSlug: "work", itemId: "cardData" }, WORK),
    ).toBeNull();
    // The Mac stops declaring its work folder but still has another Board loaded.
    const macPersonal = { ...mac, data: data("", desk("personal", [item("taxes")])) };
    const undeclared = mergeBoards([macPersonal, bots], WORK);
    expect(
      resolveBoardLinkDesk(undeclared, { deskSlug: "work", itemId: "cardData" }, WORK),
    ).toBeNull();
    expect(
      resolveBoardLinkDesk(merged, { deskSlug: "personal", itemId: "dentist" }, WORK),
    ).toBeNull();
  });

  it("prefers the primary's desk holding the item when the link names no machine", () => {
    expect(resolveBoardLinkDesk(merged, { deskSlug: "personal", itemId: "x" }, null)?.slug).toBe(
      "personal@env-bots",
    );
    expect(resolveBoardLinkDesk(merged, { deskSlug: "nobody", itemId: "x" }, WORK)).toBeNull();
    expect(resolveBoardLinkDesk(null, { deskSlug: "work", itemId: "x" }, WORK)).toBeNull();
  });

  it("resolves an Inbox link only once its own machine's Board answered, to that machine's ask", () => {
    const link = { key: "work/cardData", environmentId: BOTS };
    // The Mac answered first: its own work/cardData is not the bots' ask.
    const macOnly = mergeBoards([mac], WORK);
    expect(resolveBoardAsk({ data: macOnly, unanswered: [BOTS] }, link)).toBeUndefined();
    expect(resolveBoardAsk({ data: merged, unanswered: [] }, link)).toBe("work@env-bots/cardData");
    // The primary's own link resolves to its bare slug, whatever was guessed before it loaded.
    expect(
      resolveBoardAsk({ data: merged, unanswered: [BOTS] }, { ...link, environmentId: WORK }),
    ).toBe("work/cardData");
    // No machine: a merged key as is, once every machine answered.
    const mergedKey = { key: "work@env-bots/cardData", environmentId: null };
    expect(resolveBoardAsk({ data: macOnly, unanswered: [BOTS] }, mergedKey)).toBeUndefined();
    expect(resolveBoardAsk({ data: merged, unanswered: [] }, mergedKey)).toBe(mergedKey.key);
    // Nothing of that name on the link's machine.
    expect(
      resolveBoardAsk({ data: merged, unanswered: [] }, { key: "personal/x", environmentId: WORK }),
    ).toBeNull();
  });

  it("writes composer links with the slug the desk's own board uses", () => {
    const renamed = merged!.desks.find((entry) => entry.slug === "work@env-bots")!;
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
});

describe("loading each environment's Boards", () => {
  const scope: BoardScope = {
    environments: [
      { environmentId: WORK, label: "Mac" },
      { environmentId: BOTS, label: "bots" },
    ],
    legacy: environmentBoardSource(WORK, "/Users/me/old/.board"),
    legacyProjectKey: "",
    legacyEnvironment: WORK,
    primary: WORK,
  };
  const boards: Record<string, BoardData> = {
    [environmentBoardSource(WORK, "/Users/me/hub/.board")]: data("", desk("work", [item("a")])),
    [environmentBoardSource(WORK, "/Users/me/old/.board")]: data("", desk("old", [item("b")])),
    [environmentBoardSource(BOTS, "/home/me/.board")]: data("", desk("personal", [item("c")])),
  };
  const reading = (declared: Record<string, readonly string[] | null>): BoardReads => ({
    declaration: async (environmentId) =>
      environmentId in declared ? (declared[environmentId] ?? null) : [],
    board: async (source) => {
      const board = boards[source];
      return board ? { ok: true, data: board } : { ok: false, error: "missing" };
    },
  });
  const slugs = (results: ReadonlyMap<string, EnvironmentBoards>) =>
    boardSnapshot(scope, results).data?.desks.map((entry) => entry.slug);

  beforeEach(() => __resetBoardDataForTests());

  it("publishes a machine's Board as soon as it answers, whatever another machine does", async () => {
    let answerBots: (folders: readonly string[] | null) => void = () => {};
    const reads: BoardReads = {
      ...reading({ [WORK]: ["/Users/me/hub/.board"] }),
      declaration: (environmentId) =>
        environmentId === WORK
          ? Promise.resolve(["/Users/me/hub/.board"])
          : new Promise((resolve) => (answerBots = resolve)),
    };
    const results = new Map<string, EnvironmentBoards>();
    const published: Array<string[] | undefined> = [];
    const done = loadBoards(scope, results, reads, () => published.push(slugs(results)));
    await expect.poll(() => published).toEqual([["work"]]);
    answerBots(["/home/me/.board"]);
    await done;
    expect(published.at(-1)).toEqual(["work", "personal@env-bots"]);
  });

  it("keeps a machine's last Boards while it can't be asked, with an error line", async () => {
    const results = new Map<string, EnvironmentBoards>();
    const declared = { [WORK]: ["/Users/me/hub/.board"], [BOTS]: ["/home/me/.board"] };
    await loadBoards(scope, results, reading(declared), () => {});
    await loadBoards(scope, results, reading({ ...declared, [WORK]: null }), () => {});
    expect(slugs(results)).toEqual(["work", "personal@env-bots"]);
    expect(boardSnapshot(scope, results).error).toMatch(/^Mac: /);
  });

  it("reads this client's old setting only on its own machine, while it declares nothing", async () => {
    const results = new Map<string, EnvironmentBoards>();
    await loadBoards(scope, results, reading({ [BOTS]: ["/home/me/.board"] }), () => {});
    // The primary's old Board, not the secondary's declared one, holds Home's metric history.
    expect(boardSnapshot(scope, results)).toMatchObject({ source: scope.legacy });
    expect(slugs(results)).toEqual(["old", "personal@env-bots"]);
    const declared = { [WORK]: ["/Users/me/hub/.board"], [BOTS]: ["/home/me/.board"] };
    await loadBoards(scope, results, reading(declared), () => {});
    expect(slugs(results)).toEqual(["work", "personal@env-bots"]);
    const elsewhere = { ...scope, legacyEnvironment: "env-gone" };
    await loadBoards(elsewhere, results, reading({}), () => {});
    expect(slugs(results)).toBeUndefined();
  });

  it("keeps the objects of whatever a later read finds unchanged", async () => {
    const results = new Map<string, EnvironmentBoards>();
    const declared = { [WORK]: ["/Users/me/hub/.board"], [BOTS]: ["/home/me/.board"] };
    // A new parse each time, as every read is.
    const reads = reading(declared);
    const fresh: BoardReads = {
      ...reads,
      board: async (...args) => structuredClone(await reads.board(...args)),
    };
    const desks = () => boardSnapshot(scope, results).data!.desks;
    await loadBoards(scope, results, fresh, () => {});
    const before = desks();
    await loadBoards(scope, results, fresh, () => {});
    expect(before.length).toBeGreaterThan(0);
    desks().forEach((entry, index) => expect(entry.items).toBe(before[index]!.items));
  });

  it("shares only the machine that answered, and nothing from a stopped store", async () => {
    const plain = { ...scope, legacy: null, legacyEnvironment: null };
    const both = { [WORK]: ["/Users/me/hub/.board"], [BOTS]: ["/home/me/.board"] };
    const retired = new Map<string, EnvironmentBoards>();
    await loadBoards(plain, retired, reading(both), (id) => shareResult(retired, id, true));
    // A newer store hears the Mac stop declaring its Board.
    const current = seedResults(plain);
    await loadBoards(plain, current, reading({ ...both, [WORK]: [] }), (id) =>
      shareResult(current, id, true),
    );
    // The first store's bots answer lands late: once while live, then a whole load after it stopped.
    shareResult(retired, BOTS, true);
    expect(slugs(seedResults(plain))).toEqual(["personal@env-bots"]);
    await loadBoards(plain, retired, reading(both), (id) => shareResult(retired, id, false));
    expect(slugs(seedResults(plain))).toEqual(["personal@env-bots"]);
  });

  it("takes an open ask for gone only once its own machine's Board answered without it", async () => {
    const plain = { ...scope, legacy: null, legacyEnvironment: null };
    const botsSource = environmentBoardSource(BOTS, "/home/me/.board");
    const declared = { [WORK]: ["/Users/me/hub/.board"], [BOTS]: ["/home/me/.board"] };
    let bots: { ok: true; data: BoardData } | { ok: false; error: string } = {
      ok: true,
      data: boards[botsSource]!,
    };
    const reads: BoardReads = {
      ...reading(declared),
      board: async (source) => (source === botsSource ? bots : reading(declared).board(source, "")),
    };
    const results = new Map<string, EnvironmentBoards>();
    const state = () => boardAskState(boardSnapshot(plain, results), "personal@env-bots/c");
    // The Mac answers first; bots hasn't yet, so what its desk holds is unknown.
    await loadBoards(
      { ...plain, environments: plain.environments.slice(0, 1) },
      results,
      reads,
      () => {},
    );
    expect(state()).toBe("unknown");
    // Its first read fails, with nothing read before.
    bots = { ok: false, error: "Timed out" };
    await loadBoards(plain, results, reads, () => {});
    expect(state()).toBe("unknown");
    bots = { ok: true, data: boards[botsSource]! };
    await loadBoards(plain, results, reads, () => {});
    expect(state()).toBe("open");
    // Closed by its bot, while a read fails: the last good read still holds it.
    const done = {
      id: "c",
      ask: "Ask c",
      type: "",
      summary: "",
      domain: null,
      labels: [],
      thread: null,
    };
    const closed = data("", desk("personal", [], { done: [{ ...done, closedAt: "2026-12-20" }] }));
    bots = { ok: false, error: "Timed out" };
    await loadBoards(plain, results, reads, () => {});
    expect(state()).toBe("open");
    bots = { ok: true, data: closed };
    await loadBoards(plain, results, { ...reads, declaration: async () => null }, () => {});
    expect(state()).toBe("open");
    await loadBoards(plain, results, reads, () => {});
    expect(state()).toBe("gone");
  });

  it("takes an unreadable declaration for a failed read, never for no Boards (r2 #6)", async () => {
    const valid = JSON.stringify({ version: 1, boards: [{ folder: "/home/me/.board" }] });
    const trailingComma = valid.replace("}]", "},]");
    const results = new Map<string, EnvironmentBoards>();
    // null: bots has no declaration file.
    const load = (text: string | null) =>
      loadBoards(
        scope,
        results,
        {
          ...reading({}),
          declaration: async (environmentId) =>
            environmentId === BOTS
              ? text === null
                ? []
                : parseBoardDeclaration(text)
              : ["/Users/me/hub/.board"],
        },
        () => {},
      );
    const read = () => [slugs(results), boardSnapshot(scope, results).failed];
    await load(trailingComma);
    expect(read()).toEqual([["work"], [BOTS]]);
    expect(boardSnapshot(scope, results).error).toMatch(/^bots: .*board\.json/);
    await load(valid);
    expect(read()).toEqual([["work", "personal@env-bots"], []]);
    // Its last Boards stay listed while the declaration can't be read.
    await load(trailingComma);
    expect(read()).toEqual([["work", "personal@env-bots"], [BOTS]]);
    await load(null);
    expect(read()).toEqual([["work"], []]);
    await load(JSON.stringify({ version: 1, boards: [] }));
    expect(read()).toEqual([["work"], []]);
  });

  it("names no metric source while the primary hasn't said which Boards it has", async () => {
    const plain = { ...scope, legacy: null, legacyEnvironment: null };
    const macFolder = environmentBoardSource(WORK, "/Users/me/gone/.board");
    const botsFolder = environmentBoardSource(BOTS, "/home/me/.board");
    const source = async (declared: Record<string, readonly string[] | null>) => {
      const results = new Map<string, EnvironmentBoards>();
      await loadBoards(plain, results, reading(declared), () => {});
      return boardSnapshot(plain, results).source;
    };
    expect(boardSnapshot(plain, new Map()).source).toBe(BOARD_DISCOVERING);
    // The Mac's declaration can't be read yet: bots' Board doesn't take Home's history.
    expect(await source({ [WORK]: null, [BOTS]: ["/home/me/.board"] })).toBe(BOARD_DISCOVERING);
    // The Mac names a Board whose data can't be read: its folder still owns the history.
    expect(await source({ [WORK]: ["/Users/me/gone/.board"], [BOTS]: ["/home/me/.board"] })).toBe(
      macFolder,
    );
    expect(await source({ [WORK]: [], [BOTS]: ["/home/me/.board"] })).toBe(botsFolder);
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
    const renamed = desk("work@env-bots", [], {
      name: "work · bots",
      sourceSlug: "work",
      environmentId: BOTS,
    });
    expect(deskFilterLabel(renamed, [workDesk, renamed], labels)).toBe("work · bots");
    const unshared = desk("personal@env-bots", [], {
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
    expect(boardForEnvironment(merged, BOTS)?.desks.map((d) => d.slug)).toEqual([
      "personal@env-bots",
    ]);
    expect(boardForEnvironment(merged, WORK)?.desks.map((d) => d.slug)).toEqual(["work"]);
  });
});

it("takes a machine's copy as old by its own last good read", () => {
  const read = (readAt: number | null, errors: string[] = []): EnvironmentBoards => ({
    known: true,
    boards: [],
    statuses: [
      {
        source: environmentBoardSource(WORK, "/work"),
        environmentId: WORK,
        environmentLabel: "work",
        legacy: false,
        error: null,
        readAt,
      },
    ],
    errors,
  });
  const now = 100_000;
  expect(boardsOld(read(now - 30_000), now)).toBe(false);
  expect(boardsOld(read(now - 30_001), now)).toBe(true);
  // Never read, or its latest read failed: what it shows may be stale however recent.
  expect(boardsOld(read(null), now)).toBe(true);
  expect(boardsOld(read(now, ["work: no answer"]), now)).toBe(true);
  expect(boardsOld(undefined, now)).toBe(true);
});
