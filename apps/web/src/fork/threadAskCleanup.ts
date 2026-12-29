import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

let forget: ((environmentId: EnvironmentId) => void) | null = null;

/** The ask cache reads over the connection runtime, which so can't import it to clear it. */
export const setAskCleanup = (clear: (environmentId: EnvironmentId) => void) => {
  forget = clear;
};

export const forgetEnvironmentAsks = (environmentId: EnvironmentId) => forget?.(environmentId);
