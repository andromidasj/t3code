import {
  collectLimitPools,
  displayLimitWindows,
  exhaustedUsageWindow,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import * as Arr from "effect/Array";

const HOUR = 3_600_000;
/** Servers read limits every few minutes, so an hour without a reading means something stopped. */
const STALE_AFTER = HOUR;

/**
 * What a reading still says: how much is left, how much was left when it was last read, or, once
 * its limit has reset, nothing.
 */
export type ReadingState = "current" | "stale" | "reset";

const parseTime = (value: string | undefined) => Date.parse(value ?? "");

/** When a reading was taken, once that is too long ago for it to pass for what is left now. */
export function staleReadAt(checkedAt: string, now: number): number | null {
  const at = parseTime(checkedAt);
  return now - at > STALE_AFTER ? at : null;
}

/** The reported limit a pool member stands for: its own, or the spent weekly one that blocks it. */
function deciding({ account, window }: Pick<LimitPoolMember, "account" | "window">) {
  if (account.limits.windows.includes(window)) return window;
  return (
    account.limits.windows.find(
      ({ id, kind, usedPercent }) =>
        kind === "weekly" && usedPercent >= 100 && !id.startsWith("seven_day_"),
    ) ?? window
  );
}

export function readingState(
  member: Pick<LimitPoolMember, "account" | "window">,
  now: number,
): ReadingState {
  if (parseTime(deciding(member).resetsAt) <= now) return "reset";
  return staleReadAt(member.account.limits.checkedAt, now) === null ? "current" : "stale";
}

/**
 * A pool as its current readings tell it. An account past its reset or not read lately would skew
 * the total, so it is left out while any other one is current. With only old readings those stand,
 * and `staleSince` dates them.
 */
export function readPool(window: LimitPoolWindow, now: number) {
  const inState = (state: ReadingState) =>
    window.members.filter((member) => readingState(member, now) === state);
  const current = inState("current");
  const read = current.length > 0 ? current : inState("stale");
  const uncounted = window.members.length - read.length;
  return {
    read,
    uncounted,
    window:
      uncounted === 0 || read.length === 0
        ? window
        : (collectLimitPools(
            read.map(({ account }) => account),
            now,
          )[0]?.windows.find(({ kind, id }) => kind === window.kind && id === window.id) ?? window),
    staleSince:
      current.length > 0 || read.length === 0
        ? null
        : Math.min(...read.map(({ account }) => parseTime(account.limits.checkedAt))),
  };
}

/** When a reading next turns stale or passes its reset, so the page can wait for just that. */
export function nextReadingChange(accounts: readonly LimitAccount[], now: number): number | null {
  const times = accounts
    .flatMap(({ limits }) => [
      // One past the hour, as a reading is stale only after it.
      parseTime(limits.checkedAt) + STALE_AFTER + 1,
      ...limits.windows.map(({ resetsAt }) => parseTime(resetsAt)),
    ])
    .filter((at) => at > now);
  return times.length === 0 ? null : Math.min(...times);
}

function familyOf(driver: LimitPool["driver"], { id }: LimitPoolWindow) {
  if (driver === "antigravity") return id.replace(/-[^-]+$/, "");
  return driver === "cursor" ? id : "";
}

/**
 * Splits a provider into allowances that do not cover for each other: Antigravity meters Gemini
 * apart from Claude and GPT, and Cursor its own models apart from the rest.
 */
export function limitFamilies(pool: LimitPool): readonly LimitPool[] {
  const families = Object.values(
    Arr.groupBy(displayLimitWindows(pool), (window) => familyOf(pool.driver, window)),
  );
  if (families.length < 2) return [pool];
  return families.map((windows) => ({
    ...pool,
    windows,
    accounts: pool.accounts.filter((account) =>
      windows.some(({ members }) => members.some((member) => member.account.key === account.key)),
    ),
  }));
}

/** A limit on some models only; the provider's own limit speaks for it. */
const isScoped = ({ id }: LimitPoolWindow) => id.startsWith("seven_day_");

/** The provider's limit of the wanted length, or the closest it has. */
export function mainWindow(pool: LimitPool, wanted: "weekly" | "session") {
  const windows = displayLimitWindows(pool);
  const order =
    wanted === "session"
      ? (["session", "weekly", "monthly", "other"] as const)
      : (["weekly", "monthly", "other", "session"] as const);
  for (const kind of order) {
    const ofKind = windows.filter((window) => window.kind === kind);
    const found = ofKind.find((window) => !isScoped(window)) ?? ofKind[0];
    if (found) return found;
  }
  return undefined;
}

/** When a provider with nothing usable comes back, or null while any account can still work. */
export function blockedUntil({ driver, accounts }: LimitPool, now: number): number | null {
  const returns = accounts.map(({ limits }) => {
    const spent = exhaustedUsageWindow({ driver, models: [], usageLimits: limits }, now, null);
    if (!spent) return now;
    const at = parseTime(spent.resetsAt);
    return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
  });
  const first = Math.min(...returns);
  return first > now ? first : null;
}
