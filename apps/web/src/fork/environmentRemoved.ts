import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

type Forget = (environmentId: EnvironmentId) => void;

const forgetters: Forget[] = [];

/** For what reads over the connection runtime, which so can't import it to clear it. */
export const onEnvironmentRemoved = (forget: Forget) => void forgetters.push(forget);

export const forgetEnvironment: Forget = (environmentId) => {
  for (const forget of forgetters) forget(environmentId);
};
