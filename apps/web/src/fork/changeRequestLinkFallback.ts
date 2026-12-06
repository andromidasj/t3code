import { resolveChangeRequestLinkTarget } from "@t3tools/client-runtime/change-request-links";

/**
 * resolveChangeRequestLinkTarget, except that a link from an environment with no checkout of its
 * repository (a bot desk on a VM, with the repos on another machine) opens through any connected
 * environment that has one instead of leaving the app for the browser. An exact checkout anywhere
 * beats a host or no-remote project lent on the link's own environment.
 */
export function resolveChangeRequestLinkTargetAnywhere<
  Project extends Parameters<typeof resolveChangeRequestLinkTarget>[0]["projects"][number],
>(input: Parameters<typeof resolveChangeRequestLinkTarget<Project>>[0]) {
  const anywhere = { ...input, environmentId: undefined };
  const sourceOnly = input.environmentId === undefined;
  return (
    resolveChangeRequestLinkTarget({ ...input, lendHostProject: false }) ??
    (sourceOnly ? null : resolveChangeRequestLinkTarget({ ...anywhere, lendHostProject: false })) ??
    resolveChangeRequestLinkTarget(input) ??
    (sourceOnly ? null : resolveChangeRequestLinkTarget(anywhere))
  );
}
