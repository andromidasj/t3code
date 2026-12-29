import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { sidebarThreadKey } from "./sidebarHierarchy";
import type { ThreadAskCache } from "./threadAskCache";
import { threadAskCache, useSendingAsksStore } from "./threadAskStore";
import { askVersion, type ThreadAsk } from "./threadAsks.logic";

/** When to look for a sent answer in its conversation before its asks show again. */
const CONFIRM_AFTER_MS = [0, 3_000, 15_000, 60_000];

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
  /** The answer went out as `messageId`; its asks stay aside until the conversation shows it. */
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
  return {
    release,
    check: async () => {
      let open: ReadonlySet<string>;
      try {
        open = new Set((await cache.readNow(ref)).map(askVersion));
      } catch {
        return "unread";
      }
      return versions.every((version) => open.has(version)) ? null : "changed";
    },
    sent: async (messageId) => {
      for (const delay of CONFIRM_AFTER_MS) {
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
        const read = await cache.readNow(ref).then(
          () => true,
          () => false,
        );
        if (read && cache.log(key)?.some((entry) => entry.messageId === messageId)) break;
      }
      release();
    },
  };
}
