import * as Schema from "effect/Schema";

import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";

/** Each ask's read mark (inboxReadMark) as last opened on this device, by item key. */
export type InboxOpened = Readonly<Record<string, string>>;

const OPENED_KEY = "t3code:fork:inbox-opened";
const OpenedSchema = Schema.Record(Schema.String, Schema.String);
const NOTHING_OPENED: InboxOpened = {};

export function useInboxOpened(): InboxOpened {
  return useLocalStorage(OPENED_KEY, NOTHING_OPENED, OpenedSchema)[0];
}

export function writeInboxOpened(update: (current: InboxOpened) => InboxOpened): void {
  writeLocalStorageValue(OPENED_KEY, update, NOTHING_OPENED, OpenedSchema);
}

/** Shows those asks as unread, whatever they read as when last opened. */
export function forgetInboxOpened(keys: ReadonlyArray<string>): void {
  writeInboxOpened((current) =>
    Object.fromEntries(Object.entries(current).filter(([key]) => !keys.includes(key))),
  );
}
