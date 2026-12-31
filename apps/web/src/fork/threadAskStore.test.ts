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

it("drops the oldest saved logs past the limit, and one with an open ask or wait last", () => {
  const saved = (id: string, at: number, text: string) =>
    [
      `t3code:fork:asks:3:mac:${id}`,
      JSON.stringify({
        log: [askLogEntry({ messageId: id, role: "assistant", text, at, fromUser: false })],
        state: "s",
        progress: 1,
      }),
    ] as const;
  const kept = storage([
    ["theme", "dark"],
    saved("asks", 1, "<!-- ask:ship -->\n**Ship it?**\n<!-- /ask -->"),
    saved("waits", 1, "<!-- wait:review the review -->"),
    saved("old", 2, "Done."),
    saved("new", 3, "Done."),
    ["t3code:fork:asks:3:mac:broken", "{"],
  ]);
  trimSavedAskLogs(kept, 3);
  const keys = Array.from({ length: kept.length }, (_, index) => kept.key(index));
  const saves = ["asks", "waits", "new"].map((id) => `t3code:fork:asks:3:mac:${id}`);
  expect(keys).toEqual(["theme", ...saves]);
});
