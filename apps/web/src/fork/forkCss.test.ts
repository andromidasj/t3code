// oxlint-disable effecttsgo/node-builtin-import -- a plain test that scans the fork's CSS once.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

// `:has()` with nothing (or `*`) before it in its compound is checked against the whole page on
// every DOM change: one such rule doubled the time a streamed reply took.
const PAGE_WIDE_HAS = /(?:^|[\s,>+~{};])\*?(?::(?:is|where|not)\(\s*)*:has\(/;

it("has no page-wide :has() rule in the fork's CSS", () => {
  const files = NodeFS.readdirSync(import.meta.dirname).filter((file) => file.endsWith(".css"));
  expect(files).toContain("board.css");
  const offenders = files.filter((file) =>
    PAGE_WIDE_HAS.test(
      NodeFS.readFileSync(`${import.meta.dirname}/${file}`, "utf8").replaceAll(
        /\/\*[\s\S]*?\*\//g,
        "",
      ),
    ),
  );
  expect(offenders).toEqual([]);
});
