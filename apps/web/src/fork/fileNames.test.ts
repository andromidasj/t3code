// oxlint-disable effecttsgo/node-builtin-import -- a plain test that lists the web app's files once.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

const SOURCE_EXTENSION = /\.[jt]sx?$/;

function caseClashes(files: readonly string[]): string[][] {
  const byName = new Map<string, Set<string>>();
  for (const file of files) {
    if (!SOURCE_EXTENSION.test(file)) continue;
    const name = file.replace(SOURCE_EXTENSION, "");
    const key = name.toLowerCase();
    byName.set(key, (byName.get(key) ?? new Set()).add(name));
  }
  return [...byName.values()].filter((names) => names.size > 1).map((names) => [...names].sort());
}

describe("web source file names", () => {
  it("finds two modules that differ only by capitals", () => {
    expect(caseClashes(["fork/StatusPill.tsx", "fork/statusPill.ts"])).toEqual([
      ["fork/StatusPill", "fork/statusPill"],
    ]);
    expect(caseClashes(["fork/Board.tsx", "fork/Board.ts", "fork/board.css"])).toEqual([]);
  });

  // A Mac's disk ignores capitals, so an import of one such module loads the other and the desktop
  // build fails there, while every check on Linux passes.
  it("has none", () => {
    const src = NodePath.join(import.meta.dirname, "..");
    const files = NodeFS.readdirSync(src, { recursive: true, encoding: "utf8" });
    expect(files).toContain(NodePath.join("fork", "StatusPillView.tsx"));
    expect(caseClashes(files)).toEqual([]);
  });
});
