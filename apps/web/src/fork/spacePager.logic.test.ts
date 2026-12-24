import { describe, expect, it } from "vite-plus/test";

import { livePageAt, pagerWindow } from "./spacePager.logic";

describe("Space pager", () => {
  it("reaches one Space either way, and none past the ends", () => {
    const ids = ["home", "eye", "work", "lab"];
    expect(pagerWindow(ids, "home")).toEqual(["home", "eye"]);
    expect(pagerWindow(ids, "eye")).toEqual(["home", "eye", "work"]);
    expect(pagerWindow(ids, "lab")).toEqual(["work", "lab"]);
    expect(pagerWindow(ids, "gone")).toEqual([]);
  });

  it("goes live on the page coming into view, whichever way the fingers turn", () => {
    const copied = new Set<number>();
    let live = 1;
    const visited: number[] = [];
    for (const position of [1, 1.004, 1.1, 1.6, 1.2, 0.9, 0.4, 0]) {
      const next = livePageAt(position, live, (page) => copied.has(page));
      if (next === live) continue;
      copied.add(live);
      live = next;
      visited.push(next);
    }
    expect(visited).toEqual([2, 0]);
  });
});
