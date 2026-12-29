import { expect, it } from "vite-plus/test";

import { askProject } from "./askProject.logic";
import type { BoardItemRow } from "./board.logic";
import type { InboxProjectEntry } from "./inbox.logic";

const row = (item: object = {}, desk = "bakery") =>
  ({
    key: `${desk}/cover`,
    desk: { slug: desk },
    item: { labels: [], unblocks: [], summary: "", body: "", ...item },
  }) as unknown as BoardItemRow;
const project = (name: string, extra: { desk?: string; linear?: string; asks?: string[] } = {}) =>
  ({
    key: `${extra.desk ?? "bakery"}/${name}`,
    asks: (extra.asks ?? []).map((key) => ({ key })),
    project: {
      name,
      desk: { slug: extra.desk ?? "bakery" },
      plan: { linear: extra.linear ?? null },
    },
  }) as unknown as InboxProjectEntry;

it("finds the one project an ask's thread, names or Linear link point to, and none when two could be", () => {
  const linear = "https://linear.app/acme/project/reader-survey-1a2b3c";
  const survey = project("Reader survey", { linear });
  const menu = project("Holiday menu");
  const find = (projects: InboxProjectEntry[], ask: BoardItemRow) =>
    askProject(projects, ask)?.key ?? null;

  expect(find([survey, menu], row())).toBeNull();
  expect(find([survey, menu], row({ labels: ["reader-survey"] }))).toBe(survey.key);
  expect(find([survey, menu], row({ unblocks: ["Holiday Menu"] }))).toBe(menu.key);
  expect(
    find(
      [survey, menu],
      row({ body: "See https://linear.app/acme/project/old-name-1a2b3c/overview." }),
    ),
  ).toBe(survey.key);
  // Its thread's own project wins over a label.
  const owner = project("Covers", { asks: ["bakery/cover"] });
  expect(find([survey, owner], row({ labels: ["reader survey"] }))).toBe(owner.key);

  expect(find([survey, menu], row({ labels: ["reader survey", "holiday menu"] }))).toBeNull();
  // Two of a stronger sign settle it as unclear, whatever a weaker one says.
  const linked = project("Spring print", { linear });
  expect(
    find(
      [project("Reader survey"), menu, linked],
      row({ labels: ["reader survey", "holiday menu"], body: linear }),
    ),
  ).toBeNull();
  const theirs = project("Reader survey", { desk: "studio" });
  expect(find([theirs, survey], row({ labels: ["reader survey"] }))).toBe(survey.key);
  expect(find([theirs], row({ labels: ["reader survey"] }))).toBe(theirs.key);
});
