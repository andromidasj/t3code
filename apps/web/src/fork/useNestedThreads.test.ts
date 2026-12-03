import { describe, expect, it } from "vite-plus/test";

import { savedParentKeys } from "./useNestedThreads";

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
