import { describe, expect, it } from "vite-plus/test";

import {
  artifactNews,
  parseArtifactIndex,
  restoreRequestPlace,
  searchArtifacts,
  seenAtFirst,
  seenThrough,
  withDeskNames,
  type Artifact,
} from "./artifacts.logic";
import { parseBoardPayload } from "./boardData";

const ENVIRONMENT = "env-1";
const ROOT = "/home/bot/desk/.artifacts";
const version = (n: number, path = `studio/plan/v${n}.html`) => ({
  n,
  at: `2026-12-2${n}T10:00:00Z`,
  summary: `Change ${n}`,
  path,
});
const entry = (over: Record<string, unknown> = {}) => ({
  id: "studio/plan",
  desk: "Studio",
  title: "Launch plan",
  kind: "html",
  file: "/home/bot/desk/plan.html",
  thread: null,
  updatedAt: "2026-12-22T10:00:00Z",
  unsaved: false,
  versions: [version(2), version(1)],
  ...over,
});
const parse = (artifacts: ReadonlyArray<unknown>) => {
  const read = parseArtifactIndex(JSON.stringify({ built: "", artifacts }), ENVIRONMENT, ROOT);
  return read === "unreadable" ? [] : read;
};
const only = (over?: Record<string, unknown>): Artifact => parse([entry(over)])[0]!;

describe("parseArtifactIndex", () => {
  it.each([
    "/etc/passwd",
    "../secrets.html",
    "studio/plan/../../../secrets.html",
    "studio/plan/./v1.html",
    "studio/plan//v1.html",
    "studio/plan\\..\\..\\secrets.html",
    "studio/other/v1.html",
    "studio/plan",
  ])("never reads a version outside its artifact's folder: %s", (path) => {
    expect(only({ versions: [version(2), version(1, path)] }).versions.map(({ n }) => n)).toEqual([
      2,
    ]);
    expect(parse([entry({ versions: [version(1, path)] })])).toEqual([]);
  });

  it.each([
    "../..",
    "studio/..",
    "studio",
    "studio/plan/more",
    "/plan",
    "~/.ssh",
    "C:/Users",
    "studio/half-\ud83d",
    ".. /plan",
  ])("skips an artifact whose id isn't a desk and a name: %s", (id) => {
    expect(parse([entry({ id, versions: [version(1, `${id}/v1.html`)] }), entry()])).toHaveLength(
      1,
    );
  });

  it("skips what it can't read and keeps the rest, newest version first", () => {
    const read = parse([
      null,
      entry({ id: "studio/a", kind: "pdf" }),
      entry({ id: "studio/b", versions: "none" }),
      entry({ versions: [version(1), { n: "3" }, version(2)] }),
    ]);
    expect(read.map(({ id }) => id)).toEqual(["studio/plan"]);
    expect(read[0]!.versions.map(({ n }) => n)).toEqual([2, 1]);
  });
});

it("asks for a restore in the artifact's own desk folder, where the machine's project is", () => {
  expect(restoreRequestPlace(only(), "a1.json")).toEqual({
    folder: "/home/bot/desk/studio",
    path: ".artifact-requests/a1.json",
  });
});

it("shows and finds a desk by its Board's name, and by the index's without one", () => {
  const desk = parseBoardPayload({
    built: "",
    desks: [{ slug: "studio", name: "Bright Lights", items: [] }],
  })!.desks[0]!;
  const board = { built: "", desks: [{ ...desk, environmentId: ENVIRONMENT }] };
  const other = only({
    id: "harbor/plan",
    desk: "harbor",
    versions: [version(1, "harbor/plan/v1.html")],
  });
  const named = withDeskNames([only({ desk: "studio" }), other], board);
  expect(named.map(({ deskName }) => deskName)).toEqual(["Bright Lights", "harbor"]);
  expect(searchArtifacts(named, "bright").map(({ id }) => id)).toEqual(["studio/plan"]);
});

describe("what this device has seen", () => {
  const folder = (artifacts: ReadonlyArray<Artifact>) => ({
    environmentId: ENVIRONMENT,
    root: ROOT,
    artifacts,
  });

  it("counts everything as seen at first, then what came since", () => {
    const first = only();
    const seen = seenAtFirst({}, [folder([first])]);
    expect(artifactNews(first, seen)).toBeNull();

    const later = only({ versions: [version(4), version(3), version(2), version(1)] });
    const added = only({ id: "studio/new", versions: [version(1, "studio/new/v1.html")] });
    expect(seenAtFirst(seen, [folder([later, added])])).toBe(seen);
    expect([artifactNews(later, seen), artifactNews(added, seen)]).toEqual([2, "new"]);
    expect(artifactNews(later, seenThrough(seen, later, 4))).toBeNull();
  });

  it("doesn't make the rest new when a link opens one before the page was ever seen", () => {
    const opened = only();
    const other = only({ id: "studio/other", versions: [version(1, "studio/other/v1.html")] });
    const seen = seenAtFirst(seenThrough({}, opened, 2), [folder([opened, other])]);
    expect([artifactNews(opened, seen), artifactNews(other, seen)]).toEqual([null, null]);
  });
});
