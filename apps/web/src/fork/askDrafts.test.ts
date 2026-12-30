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

const image = (name: string) => ({
  type: "image" as const,
  id: name as never,
  name,
  mimeType: "image/png",
  sizeBytes: name.length,
  previewUrl: `data:image/png;base64,${name}`,
  file: new File([name], name, { type: "image/png" }),
});
const CSV = {
  type: "file" as const,
  id: "f2" as never,
  name: "tides.csv",
  mimeType: "text/csv",
  sizeBytes: 3,
  file: new File(["1,2"], "tides.csv", { type: "text/csv" }),
};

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
  const { moveMessageBack, moveMessageToAsk } = await import("./askFromMessage");
  const { hasUnsureNote, putNoteInBox, setNoteAside, settleAskNotes } = await import("./askNotes");
  const { readAskPress, takeAskPicks } = await import("./askPicks");
  const { createThreadAskCache } = await import("./threadAskCache");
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
    press: () => readAskPress(REF),
    take: (press: string) => takeAskPicks(REF, press),
    moveIn: () => moveMessageToAsk(REF, asks[0]!, version),
    moveBack: () => moveMessageBack(REF, version),
    box: () => useComposerDraftStore.getState().getComposerDraft(REF),
    addToBox: (...names: readonly string[]) => {
      const { addFiles, addImages } = useComposerDraftStore.getState();
      addImages(REF, names.map(image));
      addFiles(REF, [CSV], { appendReference: true });
    },
    /** The box goes out with the answers as `m2`; `log` is what the conversation says next. */
    sendNote: () => {
      setNoteAside(REF, "m2", useComposerDraftStore.getState().getComposerDraft(REF)!.prompt);
    },
    /** Every message set aside, as the store keeps it. */
    aside: () =>
      Object.entries(useComposerDraftStore.getState().draftsByThreadKey).flatMap(([name, draft]) =>
        name.includes("ask-note") ? [draft] : [],
      ),
    unsure: () => hasUnsureNote(REF),
    putInBox: () => putNoteInBox(REF, "m2"),
    drafts: useComposerDraftStore,
    /** What the conversation says next, one read after another; null is one that fails. */
    settle: async (...reads: ReadonlyArray<readonly AskLogEntry[] | null>) => {
      let read: readonly AskLogEntry[] | null = [];
      const cache = createThreadAskCache({
        read: async () => read ?? Promise.reject(new Error("offline")),
        concurrency: 1,
        retryAfterMs: 1_000,
      });
      for (read of reads) {
        await cache.readNow(REF).catch(() => undefined);
        settleAskNotes(cache);
        await vi.advanceTimersByTimeAsync(1);
      }
    },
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

it("says so where a file beside words settled on wasn't kept", async () => {
  const app = await load(ASKED);
  app.attach();
  app.writeAsk(KEY, app.ship, "Use this chart");
  app.pickAsk(KEY, [app.ship], app.ship, { answer: "Use this chart", choice: null });
  expect(app.panel()).toMatchObject({ state: "picked", files: 1 });
  localStorage.removeItem("t3code:composer-drafts:v1");
  const again = await load(ASKED);
  // The words alone answer nothing until the user has looked at them, however often it reloads.
  const waits = { files: 0, words: "Use this chart", state: "skipped" };
  expect(again.panel()).toMatchObject(waits);
  expect(again.readAskPanel(KEY, [again.ship])).toMatchObject({ answers: [], rests: false });
  expect(again.useAskPanelStore.getState()[KEY]?.problem).toContain("wasn't kept");
  again.write("Something else");
  const later = await load(ASKED);
  expect(later.panel()).toMatchObject(waits);
  later.pickAsk(KEY, [later.ship], later.ship, { answer: "Use this chart", choice: null });
  expect(later.panel()).toMatchObject({ state: "picked" });
});

it("misses a file that joined after the words, too", async () => {
  const app = await load(ASKED);
  app.writeAsk(KEY, app.ship, "Use this chart");
  app.attach();
  localStorage.removeItem("t3code:composer-drafts:v1");
  expect((await load(ASKED)).panel()).toMatchObject({ state: "skipped", files: 0 });
});

it("keeps words left for later out of a send while the user only looks", async () => {
  const both = [entry("m1", `${ask("Ship it?")}\n${ask("Rename it?", "name")}`)];
  const [ship, name] = openAsks(both);
  const asks = [ship!, name!];
  const app = await load(both);
  const answers = () => app.readAskPanel(KEY, asks).answers.length;
  app.skipAsk(KEY, asks, "ship\nm1");
  app.writeAsk(KEY, name!, "Go ahead");
  expect(answers()).toBe(1);
  expect(app.skipAsk(KEY, asks, "name\nm1").rests).toBe(true);
  app.foldAsks(KEY, asks, false);
  expect(app.readAskPanel(KEY, asks)).toMatchObject({ rests: false, allSkipped: true });
  app.openAsk(KEY, "name\nm1");
  app.openWords(KEY, name!);
  expect(answers()).toBe(0);
  app.foldAsks(KEY, asks, true);
  expect(app.readAskPanel(KEY, asks).rests).toBe(true);
  const again = await load(both);
  expect(again.readAskPanel(KEY, asks).answers).toEqual([]);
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

const inbox = () => {
  localStorage.setItem(
    "t3code:fork:settings:v1",
    JSON.stringify({ spacesEnabled: true, spaces: [{ id: "s1", threadsInbox: true }] }),
  );
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
};

it("moves the box's words and files into an answer whole, and back", async () => {
  const app = await load(ASKED);
  app.pickAsk(KEY, [app.ship], app.ship, { answer: "No", choice: 1 });
  app.write("The tide table is off.\n\nSee");
  app.addToBox("low.png", "high.png", "chart.png");
  const before = app.box()!;
  expect(app.moveIn()).toBeNull();
  expect(app.box()).toBeNull();
  expect(app.panel()).toMatchObject({ state: "picked", pick: null, files: 4 });
  expect(app.panel().words).toBe("The tide table is off.\n\nSee tides.csv");

  app.write("One more thing");
  expect(app.moveBack()).toBeNull();
  expect(app.box()!.prompt).toBe(`One more thing\n\n${before.prompt}`);
  expect(app.box()!.images.map(({ id }) => id)).toEqual(before.images.map(({ id }) => id));
  expect(app.box()!.files).toHaveLength(1);
  expect(app.panel()).toMatchObject({ pick: { answer: "No", choice: 1 }, files: 0, words: "" });
});

it("takes a moved message back only from the answer as the move left it", async () => {
  const app = await load(ASKED);
  const asks = [app.ship];
  app.pickAsk(KEY, asks, app.ship, { answer: "Yes", choice: 0 });
  app.write("Not before noon");
  app.moveIn();
  // Another choice since then is the newer answer.
  app.pickAsk(KEY, asks, app.ship, { answer: "No", choice: 1 });
  app.openWords(KEY, app.ship);
  app.moveBack();
  expect(app.message()).toBe("");
  expect(app.panel().words).toBe("Not before noon");

  const other = await load(ASKED);
  other.writeAsk(KEY, other.ship, "Go ahead");
  other.skipAsk(KEY, [other.ship], "ship\nm1");
  other.write("Not before noon");
  other.moveIn();
  expect(other.panel().state).toBe("picked");
  // Going on to the next ask settles on the words, and changes nothing about them.
  const words = other.panel().words;
  other.pickAsk(KEY, [other.ship], other.ship, { answer: words, choice: null });
  other.moveBack();
  expect(other.message()).toBe("Not before noon");
  expect(other.panel()).toMatchObject({ words: "Go ahead", state: "skipped" });
});

it("moves nothing where an answer can't hold it all", async () => {
  const app = await load(ASKED);
  app.addToBox(...Array.from({ length: 99 }, (_, index) => `${index}.png`));
  for (let index = 0; index < 8; index += 1) app.attach();
  const held = app.box()!.images.length;
  expect(app.moveIn()).toContain("no room");
  expect([app.box()!.images.length, app.panel().files]).toEqual([held, 1]);
});

it("takes only the answers that stood as Send was pressed", async () => {
  inbox();
  const app = await load(ASKED);
  expect(app.press()).toBeNull();
  app.writeAsk(KEY, app.ship, "After lunch");
  const pressed = app.press()!;
  // Without a press of Next, and with a file attached or edited, it is another answer.
  app.attach();
  expect(app.press()).not.toBe(pressed);
  expect(app.take(pressed)).toBeNull();
  expect(app.useAskPanelStore.getState()[KEY]?.problem).toContain("changed after you pressed");
  const picks = app.take(app.press()!)!;
  expect(picks.text({ text: "Then the rest.", files: [] })).toBe(
    "**Ship it?**\nAfter lunch <!-- ask:ship answered:m1 -->\nAttached: tides.csv\n\n---\n\nThen the rest.",
  );
  expect(picks.text({ text: "", files: ["low.png"] })).toContain(
    "tides.csv (file 1)\n\n---\n\nAlso attached: low.png (file 2)",
  );
  expect(app.press()).toBeNull();
  picks.end();
  expect(app.press()).not.toBeNull();
});

it("gives a message sent with answers back when it is withdrawn, not once its bot read it", async () => {
  const answer = entry(
    "m2",
    askAnswerMessage([{ ask: openAsks(ASKED)[0]!, answer: "No" }]),
    "user",
  );
  const queued = { ...answer, queued: true as const };
  const send = async () => {
    const app = await load(ASKED);
    app.write("Then the rest.");
    app.addToBox("low.png");
    app.sendNote();
    expect(app.box()).toBeNull();
    return app;
  };
  const withdrawn = await send();
  await withdrawn.settle([...ASKED, queued]);
  expect(withdrawn.box()).toBeNull();
  await withdrawn.settle([...ASKED, queued], ASKED);
  expect(withdrawn.box()!.prompt).toMatch(/^Then the rest\./u);
  expect([withdrawn.box()!.images.length, withdrawn.box()!.files.length]).toEqual([1, 1]);
  expect(withdrawn.aside()).toEqual([]);
  await withdrawn.settle(ASKED);
  expect(withdrawn.box()!.images).toHaveLength(1);

  const read = await send();
  await read.settle([...ASKED, answer], [...ASKED, answer, entry("m3", "On it.")], ASKED);
  expect(read.box()).toBeNull();
});

const REPLY = { contextId: "reply-a" } as never;
const TERMINAL = {
  id: "t1",
  threadId: ThreadId.make("t1"),
  terminalId: "default",
  terminalLabel: "Terminal 1",
  lineStart: 1,
  lineEnd: 2,
  text: "tide 3.1\ntide 3.4",
  createdAt: "2026-01-01T00:00:00.000Z",
};

it("never mixes a message that comes back with one in the box", async () => {
  const app = await load(ASKED);
  app.write("Monday's data");
  app.addToBox("low.png");
  app.drafts.getState().setTerminalContexts(REF, [TERMINAL]);
  app.drafts.getState().setReplyTo(REF, REPLY);
  const sent = app.box()!;
  app.sendNote();
  expect(app.box()).toBeNull();
  app.write("Tuesday's data");
  app.addToBox("low.png");
  const typed = app.box()!;
  // Not in the conversation, so it never arrived.
  await app.settle(ASKED);
  expect(app.box()).toEqual(typed);
  expect(app.putInBox()).toBe(false);
  expect(app.aside()).toHaveLength(1);

  // An empty box takes it only when the user says so, not as a key that sent the other repeats.
  app.drafts.getState().clearComposerContent(REF);
  await app.settle(ASKED);
  expect(app.box()).toBeNull();
  expect(app.putInBox()).toBe(true);
  expect(app.box()).toMatchObject({ prompt: sent.prompt, replyTo: REPLY });
  expect(app.box()!.terminalContexts).toMatchObject([{ text: TERMINAL.text }]);
  expect([app.box()!.images.length, app.box()!.files.length]).toEqual([1, 1]);
  expect(app.aside()).toEqual([]);
});

it("holds the answers while it isn't known whether their message arrived", async () => {
  inbox();
  const app = await load(ASKED);
  app.pickAsk(KEY, [app.ship], app.ship, { answer: "No", choice: 1 });
  app.write("Also post the update");
  app.sendNote();
  await app.settle(null);
  expect(app.unsure()).toBe(true);
  expect(app.take(app.press()!)).toBeNull();
  expect(app.useAskPanelStore.getState()[KEY]?.problem).toContain("Still checking");
  // It had arrived: neither part is there to send again.
  const answer = askAnswerMessage([{ ask: app.ship, answer: "No" }], { text: "Also", files: [] });
  await app.settle([...ASKED, entry("m2", answer, "user")]);
  expect(app.message()).toBe("");
  expect(app.unsure()).toBe(false);
});

it("gives a message back after a reload that came before its send was confirmed", async () => {
  const app = await load(ASKED);
  app.write("Also post the update");
  app.sendNote();
  app.write("A newer one");
  await vi.advanceTimersByTimeAsync(5_000);
  const again = await load(ASKED);
  expect(again.message()).toBe("A newer one");
  await again.settle(ASKED);
  expect(again.message()).toBe("A newer one");
  again.write("");
  expect(again.putInBox()).toBe(true);
  expect(again.message()).toBe("Also post the update");
});
