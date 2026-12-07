import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { describe, expect, it } from "vite-plus/test";

import type { NestedChildThreads, SidebarHierarchyThread } from "./sidebarHierarchy";
import { collectVisibleChildKeys, resolveRowExpanded, savedParentKeys } from "./useNestedThreads";

// Children are keyed by their environment and id, like real threads.
const nestedEntry = (
  parentKey: string,
  placement: "row" | "tile",
  children: readonly string[],
): NestedChildThreads<SidebarHierarchyThread> => ({
  parentKey,
  parentRef: parseScopedThreadKey(parentKey)!,
  placement,
  threads: children.map(
    (key) => ({ environmentId: "env", id: key.replace("env:", "") }) as SidebarHierarchyThread,
  ),
  finished: [],
  status: null,
});

describe("row toggle hidden by the layout", () => {
  const nestedByParentKey = new Map([
    ["env:row", nestedEntry("env:row", "row", ["env:row-lane"])],
    ["env:dimmed", nestedEntry("env:dimmed", "row", ["env:dimmed-lane"])],
    ["env:tile", nestedEntry("env:tile", "tile", ["env:tile-lane"])],
  ]);
  const hierarchy = {
    nestedByParentKey,
    hiddenParents: [{ key: "env:dimmed" }],
  } as never;
  const collapsed = new Set(["env:row", "env:dimmed", "env:tile"]);
  const base = { collapsed, routeRowParent: null, routeClosedByUser: false, hierarchy };

  it("keeps a collapsed lane group closed while its toggle shows", () => {
    expect(resolveRowExpanded({ ...base, parentKey: "env:row", rowToggleHidden: false })).toBe(
      false,
    );
  });

  it("forces regular row parents expanded, and only those", () => {
    const expanded = (parentKey: string) =>
      resolveRowExpanded({ ...base, parentKey, rowToggleHidden: true });
    expect(expanded("env:row")).toBe(true);
    // Hidden parents and tiles keep their own toggles.
    expect(expanded("env:dimmed")).toBe(false);
    expect(expanded("env:tile")).toBe(false);
  });

  it("lists the forced-open parents' children as visible for Action needed", () => {
    const visible = (rowToggleHidden: boolean) =>
      collectVisibleChildKeys({
        nestedByParentKey,
        renderedRowKeys: ["env:row", "env:dimmed"],
        expanded: (parentKey) => resolveRowExpanded({ ...base, parentKey, rowToggleHidden }),
        finishedExpanded: () => false,
        openTileKey: null,
      });
    expect([...visible(false)]).toEqual([]);
    expect([...visible(true)]).toEqual(["env:row-lane"]);
  });
});

describe("savedParentKeys", () => {
  it("keeps other Spaces' parents when one parent toggles", () => {
    expect(savedParentKeys(["space-a:parent"], "space-b:parent", true)).toEqual([
      "space-a:parent",
      "space-b:parent",
    ]);
    expect(savedParentKeys(["space-a:parent", "space-b:parent"], "space-b:parent", false)).toEqual([
      "space-a:parent",
    ]);
  });

  it("saves a key once, newest last, and keeps only the newest 200", () => {
    const keys = Array.from({ length: 200 }, (_, index) => `parent-${index}`);
    const saved = savedParentKeys(keys, "parent-0", true);
    expect(saved).toHaveLength(200);
    expect(saved.at(-1)).toBe("parent-0");
    const capped = savedParentKeys(keys, "new", true);
    expect(capped).toHaveLength(200);
    expect(capped[0]).toBe("parent-1");
    expect(capped.at(-1)).toBe("new");
  });
});
