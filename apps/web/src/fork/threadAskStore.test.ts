import { expect, it } from "vite-plus/test";

import { trimSavedAskLogs } from "./threadAskStore";
import { askLogEntry } from "./threadAsks.logic";

function storage(entries: ReadonlyArray<readonly [string, string]>): Storage {
  const map = new Map(entries);
  return {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
  };
}

it("drops the oldest saved logs past the limit, and one with an open ask last", () => {
  const saved = (id: string, at: number, text: string) =>
    [
      `t3code:fork:asks:1:mac:${id}`,
      JSON.stringify({
        log: [askLogEntry({ messageId: id, role: "assistant", text, at, fromUser: false })],
        state: "s",
        progress: 1,
      }),
    ] as const;
  const kept = storage([
    ["theme", "dark"],
    saved("asks", 1, "<!-- ask:ship -->\n**Ship it?**\n<!-- /ask -->"),
    saved("old", 2, "Done."),
    saved("new", 3, "Done."),
    ["t3code:fork:asks:1:mac:broken", "{"],
  ]);
  trimSavedAskLogs(kept, 2);
  const keys = Array.from({ length: kept.length }, (_, index) => kept.key(index));
  expect(keys).toEqual(["theme", "t3code:fork:asks:1:mac:asks", "t3code:fork:asks:1:mac:new"]);
});
