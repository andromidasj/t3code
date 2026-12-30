import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { askAnswerMessage, askLogEntry, openAsks, type AskLogEntry } from "./threadAsks.logic";

const REF = scopeThreadRef(EnvironmentId.make("mac"), ThreadId.make("t1"));
const KEY = "mac:t1";

const entry = (messageId: string, text: string, role: "user" | "assistant" = "assistant") =>
  askLogEntry({ messageId, role, text, at: 1, fromUser: role === "user" });
const ask = (question: string, id = "ship") =>
  `<!-- ask:${id} -->\n**${question}**\n1. Yes\n2. No\n<!-- /ask -->`;
const ASKED = [entry("m1", ask("Ship it?"))];

function memoryStorage(): Storage {
  const map = new Map<string, string>();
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

/** The app as it loads with what was saved, its thread's conversation holding `log`. */
async function load(log: readonly AskLogEntry[], listed = true) {
  vi.resetModules();
  localStorage.setItem(
    "t3code:fork:asks:2:mac:t1",
    JSON.stringify({ log, state: "s", progress: 1 }),
  );
  const { useComposerDraftStore } = await import("~/composerDraftStore");
  const { useThreadUndoNotice } = await import("~/hooks/showThreadUndoNotice");
  const store = await import("./askPanelStore");
  const { discardThreadDraft } = await import("./askDrafts");
  const { askFilesItem } = await import("./askFiles");
  const { replyAttachmentsDraftId } = await import("./inboxReply");
  const { readAsksToAnswer, threadAskCache } = await import("./threadAskStore");
  if (listed) threadAskCache.request([], new Set([KEY]));
  const asks = readAsksToAnswer(KEY);
  const version = "ship\nm1";
  const files = replyAttachmentsDraftId(askFilesItem(KEY, version));
  return {
    ...store,
    ship: asks[0]!,
    drafted: () => store.readAskDrafts(KEY).length > 0,
    panel: () => store.readAskPanel(KEY, asks).rows[0]!,
    attach: () =>
      useComposerDraftStore.getState().addFiles(files, [
        {
          type: "file",
          id: "f1" as never,
          name: "tides.csv",
          mimeType: "text/csv",
          sizeBytes: 3,
          file: new File(["1,2"], "tides.csv", { type: "text/csv" }),
        },
      ]),
    message: () => useComposerDraftStore.getState().getComposerDraft(REF)?.prompt ?? "",
    write: (text: string) => useComposerDraftStore.getState().setPrompt(REF, text),
    discard: (answers = true) => discardThreadDraft(REF, answers),
    undo: () => useThreadUndoNotice.getState().notice!.undo(),
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.useFakeTimers();
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("counts a pick, words or a file as a draft, not a skip, an open field or blanks", async () => {
  const app = await load(ASKED);
  const { ship } = app;
  app.skipAsk(KEY, [ship], "ship\nm1");
  app.openWords(KEY, ship);
  app.writeAsk(KEY, ship, "  \n");
  expect(app.drafted()).toBe(false);
  app.writeAsk(KEY, ship, "After lunch");
  app.closeWords(KEY, "ship\nm1");
  expect(app.drafted()).toBe(true);
  app.writeAsk(KEY, ship, "");
  expect(app.drafted()).toBe(false);
  app.attach();
  expect(app.drafted()).toBe(true);
  app.discard();
  expect(app.drafted()).toBe(false);
  app.pickAsk(KEY, [ship], ship, { answer: "No", choice: 1 });
  expect(app.drafted()).toBe(true);
});

it("discards the message and the answers together, and one Undo brings back both", async () => {
  const app = await load(ASKED);
  app.write("half a message");
  app.writeAsk(KEY, app.ship, "After lunch");
  app.attach();
  app.discard();
  expect([app.message(), app.drafted(), app.panel().files]).toEqual(["", false, 0]);
  await app.undo();
  expect(app.message()).toBe("half a message");
  expect(app.panel()).toMatchObject({ words: "After lunch", files: 1, writing: true });

  // Answers alone go and come back too, but never over a newer one.
  app.write("");
  app.discard();
  expect(app.drafted()).toBe(false);
  app.pickAsk(KEY, [app.ship], app.ship, { answer: "No", choice: 1 });
  await app.undo();
  expect(app.panel()).toMatchObject({ pick: { answer: "No" }, words: "" });
});

it("discards no answer its row doesn't show, and marks a thread no list reads", async () => {
  const app = await load(ASKED);
  app.write("half a message");
  app.pickAsk(KEY, [app.ship], app.ship, { answer: "No", choice: 1 });
  app.discard(false);
  expect([app.message(), app.drafted()]).toEqual(["", true]);
  expect((await load(ASKED, false)).drafted()).toBe(true);
});

it("saves each ask apart, so another window's older copy costs nothing", async () => {
  const both = [entry("m1", `${ask("Ship it?")}\n${ask("Rename it?", "name")}`)];
  const [ship, name] = openAsks(both);
  const here = await load(both);
  const there = await load(both);
  here.writeAsk(KEY, ship!, "After lunch");
  there.writeAsk(KEY, name!, "Harbor");
  const words = (await load(both)).useAskPanelStore.getState()[KEY]?.words;
  expect(words).toMatchObject({
    "ship\nm1": { text: "After lunch" },
    "name\nm1": { text: "Harbor" },
  });
});

it("never brings back what a newer answer replaced where there was no room for that", async () => {
  const app = await load(ASKED);
  app.writeAsk(KEY, app.ship, "Go ahead");
  const setItem = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  app.writeAsk(KEY, app.ship, "Hold off");
  setItem.mockRestore();
  expect((await load(ASKED)).drafted()).toBe(false);
});

it("asks again for words settled on with a file that wasn't kept", async () => {
  const app = await load(ASKED);
  app.attach();
  app.writeAsk(KEY, app.ship, "Use this chart");
  app.pickAsk(KEY, [app.ship], app.ship, { answer: "Use this chart", choice: null });
  expect(app.panel()).toMatchObject({ state: "picked", files: 1 });
  localStorage.removeItem("t3code:composer-drafts:v1");
  expect((await load(ASKED)).panel()).toMatchObject({
    state: "left",
    files: 0,
    words: "Use this chart",
  });
});

it("keeps answers over a reload, for the question they were given to only", async () => {
  const before = await load(ASKED);
  before.pickAsk(KEY, [before.ship], before.ship, { answer: "No", choice: 1 });
  expect((await load(ASKED)).panel()).toMatchObject({ state: "picked", pick: { choice: 1 } });

  const after = await load([...ASKED, entry("m2", ask("Ship it on Friday?"))]);
  expect(after.drafted()).toBe(false);
  expect(after.panel()).toMatchObject({ state: "left", pick: null, version: "ship\nm2" });
  expect(after.useAskPanelStore.getState()[KEY]?.picks["ship\nm1"]).toMatchObject({ answer: "No" });
});

it("forgets a sent answer on the next load once its bot has read it", async () => {
  const before = await load(ASKED);
  const { ship } = before;
  before.pickAsk(KEY, [ship], ship, { answer: "No", choice: 1 });
  before.tryAsks(KEY, {
    "ship\nm1": { messageId: "m2", choice: "No", words: "", files: [] },
  });
  const answer = entry("m2", askAnswerMessage([{ ask: ship, answer: "No" }]), "user");
  const picks = async (log: readonly AskLogEntry[]) =>
    Object.keys((await load(log)).useAskPanelStore.getState()[KEY]?.picks ?? {});
  expect(openAsks([...ASKED, answer])).toEqual([]);
  // Until its bot says more it can be taken back, and its question then shows the answer again.
  expect(await picks([...ASKED, { ...answer, queued: true }])).toEqual(["ship\nm1"]);
  expect(await picks([...ASKED, answer])).toEqual(["ship\nm1"]);
  expect(await picks([...ASKED, answer, entry("m3", "Not shipped.")])).toEqual([]);
  expect(await picks(ASKED)).toEqual([]);
});
