import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { LimitAccount } from "@t3tools/shared/usageLimits";

function partsOf({ driver, displayName, email, plan, environments, sourceLabel }: LimitAccount) {
  const provider = PROVIDER_DISPLAY_NAMES[driver] ?? String(driver);
  // A login left with its provider's name says nothing about whose it is.
  const isNamed = displayName !== null && displayName.toLowerCase() !== provider.toLowerCase();
  const parts = [
    isNamed ? displayName : null,
    email,
    plan,
    environments.map(({ label }) => label).join(", ") || sourceLabel,
  ].filter((part) => part != null && part !== "");
  return isNamed || email ? parts : [displayName ?? provider, ...parts];
}

/** An account's name or e-mail, with as much after it as tells it from the others beside it. */
export function accountLabel(account: LimitAccount, beside: readonly LimitAccount[]): string {
  const parts = partsOf(account);
  let others = beside.filter(({ key }) => key !== account.key).map(partsOf);
  let count = 0;
  do {
    const part = parts[count];
    others = others.filter((other) => other[count] === part);
    count += 1;
  } while (others.length > 0 && count < parts.length);
  return parts.slice(0, count).join(" · ");
}
