// oxlint-disable effecttsgo/node-builtin-import -- a plain test that scans the fork's CSS once.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

// A streamed reply changes the page many times a second, and each change rechecks every `:has()`
// that could see it: one with nothing before it in its compound sees the whole page, and one that
// looks inside its element sees all of that. So a rule here names its element and looks only at
// the siblings after it.
const PAGE_WIDE_HAS = /(?:^|[\s,>+~{};])\*?(?::(?:is|where|not)\(\s*)*:has\(/;
const INWARD_HAS = /:has\((?!\s*[~+])/;

it("has no :has() rule in the fork's CSS that a streamed reply rechecks", () => {
  const files = NodeFS.readdirSync(import.meta.dirname).filter((file) => file.endsWith(".css"));
  expect(files).toContain("board.css");
  const offenders = files.filter((file) => {
    const css = NodeFS.readFileSync(`${import.meta.dirname}/${file}`, "utf8");
    const rules = css.replaceAll(/\/\*[\s\S]*?\*\//g, "");
    return PAGE_WIDE_HAS.test(rules) || INWARD_HAS.test(rules);
  });
  expect(offenders).toEqual([]);
});
