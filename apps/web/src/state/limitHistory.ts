import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { LimitSample } from "@t3tools/shared/limitForecast";
import { collectLimitAccounts, type LimitAccount } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";

const STORAGE_KEY = "t3code:limit-history:v1";
const MINUTE = 60_000;
const HOUR = 60;
const DAY = 24 * HOUR;

type WindowKind = ServerProviderUsageWindow["kind"];

/** How far back the page looks at a limit of each kind, in milliseconds. */
export const LIMIT_LOOK_BACK: Record<WindowKind, number> = {
  session: 12 * HOUR * MINUTE,
  weekly: 3 * DAY * MINUTE,
  monthly: 14 * DAY * MINUTE,
  other: 4 * DAY * MINUTE,
};
/** The longest stretch a burn rate averages over, which the view's left edge needs before it. */
const BURN_REACH = DAY;
/** In minutes: how close readings may be, for the last day and before that. */
const SPACING = { recent: 10, older: HOUR };
const MAX_SERIES = 64;

// [minute read, percent left, minute it resets or 0]
const Reading = Schema.Tuple([Schema.Number, Schema.Number, Schema.Number]);
const LimitHistorySchema = Schema.Record(Schema.String, Schema.Array(Reading));
type LimitHistory = typeof LimitHistorySchema.Type;
type Reading = typeof Reading.Type;
const EMPTY: LimitHistory = {};

const keptMinutes = (kind: WindowKind) => LIMIT_LOOK_BACK[kind] / MINUTE + BURN_REACH;

/** Enough to tell a person's accounts apart, without writing their addresses to storage again. */
function shortHash(text: string) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text))
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return hash.toString(36);
}

/** The workspace too: switching it keeps the e-mail and swaps the limits. */
function loginOf({ driver, email, workspaceId = "", limits }: LimitAccount) {
  const login = email?.trim().toLowerCase() || limits.credentialFingerprint;
  return login === undefined ? null : `${driver}:${login}:${workspaceId}`;
}

/**
 * A name for each account that stays the same whichever computer reports it first. `account.key`
 * names the first computer connected, so by itself it would start the history over. `known` is
 * every account, as accounts of one e-mail that do not name their workspace look the same.
 */
function historyIds(known: readonly LimitAccount[]) {
  const seen = new Map<string, number>();
  for (const account of known) {
    const login = loginOf(account);
    if (login !== null) seen.set(login, (seen.get(login) ?? 0) + 1);
  }
  return (account: LimitAccount) => {
    const login = loginOf(account);
    return shortHash(login !== null && (seen.get(login) ?? 0) < 2 ? login : account.key);
  };
}

const seriesKey = (id: string, { kind, id: windowId }: ServerProviderUsageWindow) =>
  `${id} ${kind} ${windowId}`;
const kindOfSeries = (key: string) => key.split(" ")[1] as WindowKind;

/** Drops what no view reaches back to, and thins what is older than a day to one an hour. */
function compact(readings: readonly Reading[], kind: WindowKind, minute: number) {
  const kept: Reading[] = [];
  readings.forEach((reading, index) => {
    const age = minute - reading[0];
    if (age > keptMinutes(kind)) return;
    const previous = kept.at(-1);
    const next = readings[index + 1];
    // The readings on both sides of a reset stay, or its jump would move.
    const atRefill =
      (next !== undefined && next[1] > reading[1]) ||
      (previous !== undefined && reading[1] > previous[1]);
    if (age > DAY && previous && !atRefill && reading[0] - previous[0] < SPACING.older) return;
    kept.push(reading);
  });
  return kept;
}

/** Adds a reading, or moves the last one along while nothing changes. Null when nothing is due. */
function withReading(readings: readonly Reading[], next: Reading, kind: WindowKind) {
  const last = readings.at(-1);
  if (last && next[0] <= last[0]) return null;
  const same = (a: Reading | undefined, b: Reading) =>
    a !== undefined && a[1] === b[1] && Math.abs(a[2] - b[2]) <= 2;
  const isRefill = last !== undefined && next[1] > last[1];
  if (last && !isRefill && next[0] - last[0] < SPACING.recent) return null;
  const earlier =
    same(last, next) && same(readings.at(-2), next) ? readings.slice(0, -1) : readings;
  return compact([...earlier, next], kind, next[0]);
}

/** The history with every account's current reading in it, or null when there is nothing to save. */
export function recordLimits(
  history: LimitHistory,
  accounts: readonly LimitAccount[],
  now: number,
): LimitHistory | null {
  const minute = Math.round(now / MINUTE);
  const idOf = historyIds(accounts);
  const next: Record<string, readonly Reading[]> = { ...history };
  let changed = false;
  for (const account of accounts) {
    const { limits } = account;
    const id = idOf(account);
    // Another computer's clock may run ahead; its readings are from now at the latest.
    const readAt = Math.min(minute, Math.round(Date.parse(limits.checkedAt) / MINUTE));
    if (!Number.isFinite(readAt)) continue;
    for (const window of limits.windows) {
      const resetsAt = Math.round(Date.parse(window.resetsAt ?? "") / MINUTE) || 0;
      // From before the reset, it says nothing about now.
      if (resetsAt > 0 && resetsAt <= readAt) continue;
      const at = seriesKey(id, window);
      const left = Math.round((100 - window.usedPercent) * 10) / 10;
      const readings = withReading(next[at] ?? [], [readAt, left, resetsAt], window.kind);
      if (!readings) continue;
      next[at] = readings;
      changed = true;
    }
  }
  if (!changed) return null;
  const lastRead = (readings: readonly Reading[]) => readings.at(-1)?.[0] ?? 0;
  return Object.fromEntries(
    Object.entries(next)
      .filter(([at, readings]) => minute - lastRead(readings) <= keptMinutes(kindOfSeries(at)))
      .sort(([, left], [, right]) => lastRead(right) - lastRead(left))
      .slice(0, MAX_SERIES),
  );
}

function record() {
  try {
    const accounts = collectLimitAccounts(
      appAtomRegistry.get(environmentPresentations.presentationsWithProvidersAtom),
    );
    if (accounts.length === 0) return;
    const history = readLocalStorageValue(STORAGE_KEY, EMPTY, LimitHistorySchema);
    const next = recordLimits(history, accounts, Date.now());
    if (next) writeLocalStorageValue(STORAGE_KEY, next, EMPTY, LimitHistorySchema);
  } catch (error) {
    console.error("Could not record limit history.", error);
  }
}

/**
 * Providers only say what is left now, so the past is kept as it is reported. A timer rather than a
 * subscription: servers push far more often than a reading is worth keeping.
 */
export function startLimitHistory() {
  record();
  setInterval(record, SPACING.recent * MINUTE);
}

export type LimitHistoryOf = (
  account: LimitAccount,
  window: ServerProviderUsageWindow,
) => readonly LimitSample[];

/** `known` is every account the recorder sees, not only the ones on screen. */
export function useLimitHistory(known: readonly LimitAccount[]): LimitHistoryOf {
  const [history] = useLocalStorage(STORAGE_KEY, EMPTY, LimitHistorySchema);
  const idOf = historyIds(known);
  return (account, window) =>
    (history[seriesKey(idOf(account), window)] ?? []).map(([minute, remaining, reset]) => ({
      at: minute * MINUTE,
      remaining,
      resetsAt: reset === 0 ? null : reset * MINUTE,
    }));
}
