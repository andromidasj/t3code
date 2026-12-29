import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { sidebarThreadKey } from "./sidebarHierarchy";
import type { ThreadAskCache } from "./threadAskCache";
import { threadAskCache, useSendingAsksStore } from "./threadAskStore";
import { askVersion, type ThreadAsk } from "./threadAsks.logic";

/** The time between looks for a sent answer in its conversation. */
const CONFIRM_EVERY_MS = 5_000;
/** Asks whose answer couldn't be looked for by then can be answered again, checked as any answer. */
const CONFIRM_WITHIN_MS = 60_000;

/** A check that takes longer says too little by then: the ask may have been answered elsewhere. */
const CHECK_WITHIN_MS = 10_000;

/** When to look for an answer whose send failed, which the machine may still have taken. */
const LANDED_AFTER_MS = [1_000, 2_000, 3_000, 4_000, 5_000];
/** How long that may take, reads that hang included. */
const LANDED_WITHIN_MS = 20_000;

const threadKeyOf = (ref: ScopedThreadRef) =>
  sidebarThreadKey({ environmentId: ref.environmentId, id: ref.threadId });

function setSending(key: string, change: (versions: Set<string>) => void): void {
  useSendingAsksStore.setState((current) => {
    const versions = new Set(current[key]);
    change(versions);
    const { [key]: _versions, ...others } = current;
    return versions.size === 0 ? others : { ...others, [key]: versions };
  }, true);
}

/** Whether an answer to the ask is on its way, read now. */
export const askSending = (ref: ScopedThreadRef, version: string): boolean =>
  useSendingAsksStore.getState()[threadKeyOf(ref)]?.has(version) === true;

export interface AskHold {
  /**
   * Whether the asks still stand as they were shown, by a read that starts now: null, or why the
   * answer must not go out.
   */
  readonly check: () => Promise<"changed" | "unread" | null>;
  /**
   * Whether an answer whose send failed is in the conversation all the same. False too when that
   * can't be read: a new try is checked against the conversation first.
   */
  readonly landed: (messageId: string) => Promise<boolean>;
  /**
   * The answer went out as `messageId`; its asks take no other until the conversation shows it, or
   * shows that it was withdrawn.
   */
  readonly sent: (messageId: string) => Promise<void>;
  /** It didn't go out, so its asks can be answered again. */
  readonly release: () => void;
}

/**
 * Takes `asks` for one answer, synchronously, so a second press or key can't send another; null
 * while any of them has one on its way.
 */
export function holdAsks(
  ref: ScopedThreadRef,
  asks: readonly ThreadAsk[],
  cache: Pick<ThreadAskCache, "readNow" | "log"> = threadAskCache,
): AskHold | null {
  const key = threadKeyOf(ref);
  const versions = asks.map(askVersion);
  if (versions.some((version) => askSending(ref, version))) return null;
  setSending(key, (held) => {
    for (const version of versions) held.add(version);
  });
  const release = () =>
    setSending(key, (held) => {
      for (const version of versions) held.delete(version);
    });
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Whether the conversation holds `messageId`; null when it can't be read. */
  const holds = async (messageId: string): Promise<boolean | null> => {
    try {
      await cache.readNow(ref);
    } catch {
      return null;
    }
    return cache.log(key)?.some((entry) => entry.messageId === messageId) === true;
  };
  return {
    release,
    check: async () => {
      const late = wait(CHECK_WITHIN_MS).then(() => null);
      const asks = await Promise.race([cache.readNow(ref).catch(() => null), late]);
      if (asks === null) return "unread";
      const open = new Set(asks.map(askVersion));
      return versions.every((version) => open.has(version)) ? null : "changed";
    },
    landed: async (messageId) => {
      const until = Date.now() + LANDED_WITHIN_MS;
      for (const delay of LANDED_AFTER_MS) {
        // A read that fails just before the end leaves less than the next delay.
        await wait(Math.min(delay, until - Date.now()));
        if (Date.now() >= until) break;
        const late = wait(until - Date.now()).then(() => null);
        const found = await Promise.race([holds(messageId), late]);
        if (found !== null) return found;
        if (Date.now() >= until) break;
      }
      return false;
    },
    sent: async (messageId) => {
      const until = Date.now() + CONFIRM_WITHIN_MS;
      let missing = 0;
      while (Date.now() < until) {
        const late = wait(until - Date.now()).then(() => null);
        const found = await Promise.race([holds(messageId), late]);
        if (found === false) missing += 1;
        // Read twice without it, the message was taken back out of the queue.
        if (found === true || missing === 2) break;
        await wait(Math.min(CONFIRM_EVERY_MS, until - Date.now()));
      }
      release();
    },
  };
}
