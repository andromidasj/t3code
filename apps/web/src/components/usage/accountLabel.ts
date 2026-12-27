import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { LimitAccount } from "@t3tools/shared/usageLimits";

const providerName = ({ driver }: LimitAccount) => PROVIDER_DISPLAY_NAMES[driver] ?? String(driver);

/** A login left with its provider's name says nothing about whose it is. */
export const isNamed = (account: LimitAccount) =>
  account.displayName !== null &&
  account.displayName.toLowerCase() !== providerName(account).toLowerCase();

/** Whether anything but its provider names this account. */
export const hasIdentity = (account: LimitAccount) => isNamed(account) || Boolean(account.email);

function partsOf(account: LimitAccount) {
  const { displayName, email, plan, environments, sourceLabel, workspaceId } = account;
  const parts = [
    isNamed(account) ? displayName : null,
    email,
    plan,
    environments.map(({ label }) => label).join(", ") || sourceLabel,
    // One login can have several workspaces on the same plan.
    workspaceId ? `#${workspaceId.slice(-6)}` : null,
  ].flatMap((part) => part || []);
  return hasIdentity(account) ? parts : [displayName ?? providerName(account), ...parts];
}

/**
 * An account's name or e-mail, with as much after it as tells it from the others beside it.
 * `hideEmail` stands in for whatever holds an address.
 */
export function accountLabel(
  account: LimitAccount,
  beside: readonly LimitAccount[],
  hideEmail: (email: string) => string = (email) => email,
): string {
  const shownParts = (one: LimitAccount) =>
    partsOf(one).map((part) => (part.includes("@") ? hideEmail(part) : part));
  const parts = shownParts(account);
  let others = beside.filter(({ key }) => key !== account.key).map(shownParts);
  let count = 0;
  do {
    const part = parts[count];
    others = others.filter((other) => other[count] === part);
    count += 1;
  } while (others.length > 0 && count < parts.length);
  return parts.slice(0, count).join(" · ");
}
