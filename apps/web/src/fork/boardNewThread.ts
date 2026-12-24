import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  clampManagedRuntimeMode,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ModelSelection,
  ProjectId,
  RuntimeMode,
  type ManagedPolicySummary,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import type { ClientSettings } from "@t3tools/contracts/settings";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";

import { useNowAfterDeadlines } from "~/hooks/useDeadline";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import {
  getClientSettings,
  mergeEnvironmentSettings,
  useClientSettings,
} from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "~/providerInstances";
import { readProject, useProject } from "~/state/entities";
import {
  readEnvironment,
  readEnvironmentProviders,
  useEnvironment,
  useEnvironmentProvidersIgnoringCheckedAt,
} from "~/state/environments";
import { DEFAULT_RUNTIME_MODE } from "~/types";

const CHOICE_KEY = "t3code:fork:board-new-thread:";

/** What was picked for one ask's new thread, each on its own; the rest follows the project. */
const NewThreadChoice = Schema.NullOr(
  Schema.Struct({
    modelSelection: Schema.optionalKey(ModelSelection),
    runtimeMode: Schema.optionalKey(RuntimeMode),
    worktree: Schema.optionalKey(Schema.Boolean),
    startFromOrigin: Schema.optionalKey(Schema.Boolean),
    /** A branch names something only in its own project. */
    base: Schema.optionalKey(Schema.Struct({ project: Schema.String, branch: Schema.String })),
  }),
);
export type BoardNewThreadChoice = NonNullable<typeof NewThreadChoice.Type>;

export function clearBoardNewThreadChoice(itemKey: string): void {
  writeLocalStorageValue(CHOICE_KEY + itemKey, null, null, NewThreadChoice);
}

/** What a new thread starts with; `worktree` is null when it works in the project folder. */
export interface BoardNewThread {
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly worktree: {
    /** The picked base; null follows the project's default branch. */
    readonly baseBranch: string | null;
    readonly startFromOrigin: boolean;
  } | null;
}

interface NewThreadFacts {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly project: EnvironmentProject | null;
  readonly settings: ServerSettings;
  readonly clientSettings: ClientSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly managedPolicy: ManagedPolicySummary | undefined;
  readonly now: number;
}

/**
 * What an ask's new thread starts with: the project's defaults, as the New thread button picks
 * them, under the ask's own choice. A picked model or permission the project's machine doesn't
 * offer gives way to the default. Null when there is no model to start with.
 */
function resolveBoardNewThread(
  facts: NewThreadFacts,
  choice: BoardNewThreadChoice | null,
): BoardNewThread | null {
  const { environmentId, projectId, providers, settings } = facts;
  const resolved = resolveProjectSettings(settings, projectId, facts.project ?? undefined).settings;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const picked = choice?.modelSelection;
  const pickedEntry = entries.find((entry) => entry.instanceId === picked?.instanceId);
  const pickedOffered =
    pickedEntry?.enabled === true &&
    pickedEntry.isAvailable &&
    getCustomModelOptionsByInstance(
      mergeEnvironmentSettings(settings, facts.clientSettings),
      providers,
    )
      .get(pickedEntry.instanceId)
      ?.some((option) => option.slug === picked?.model && !option.isUnavailable) === true;
  const defaultSelection =
    resolved.defaultModelSelection ??
    resolveProjectDefaultProviderModelSelection(providers, settings, projectId);
  const { selection: modelSelection } = resolveNewThreadModelSelection({
    defaultSelection,
    explicitSelection: (pickedOffered && picked) || null,
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId,
    now: facts.now,
  });
  if (!modelSelection) return null;
  const modes = entries.find((entry) => entry.instanceId === modelSelection.instanceId)?.snapshot
    .supportedRuntimeModes;
  const mode = choice?.runtimeMode;
  const modeOffered =
    mode !== undefined &&
    (modes === undefined || modes.length === 0 || modes.includes(mode)) &&
    clampManagedRuntimeMode(facts.managedPolicy, mode) === mode;
  const base =
    choice?.base?.project === scopedProjectKey(scopeProjectRef(environmentId, projectId))
      ? choice.base.branch
      : null;
  return {
    modelSelection,
    runtimeMode: modeOffered ? mode : (resolved.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE),
    worktree:
      choice?.worktree === true
        ? {
            baseBranch: base,
            startFromOrigin: choice.startFromOrigin ?? resolved.newWorktreesStartFromOrigin,
          }
        : null,
  };
}

/** What the ask's answer starts a new thread in the project with, as its controls show it. */
export function readBoardNewThread(
  itemKey: string,
  environmentId: EnvironmentId,
  projectId: ProjectId,
): BoardNewThread | null {
  const config = readEnvironment(environmentId)?.serverConfig;
  if (!config) return null;
  return resolveBoardNewThread(
    {
      environmentId,
      projectId,
      project: readProject(scopeProjectRef(environmentId, projectId)),
      settings: config.settings,
      clientSettings: getClientSettings(),
      providers: readEnvironmentProviders(environmentId) ?? [],
      managedPolicy: config.managedPolicy,
      now: Date.now(),
    },
    readLocalStorageValue(CHOICE_KEY + itemKey, null, NewThreadChoice),
  );
}

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

/** readBoardNewThread for its controls, with what they list and how they change it. */
export function useBoardNewThread(
  itemKey: string,
  environmentId: EnvironmentId,
  projectId: ProjectId,
) {
  const config = useEnvironment(environmentId)?.serverConfig;
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? NO_PROVIDERS;
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const clientSettings = useClientSettings();
  const [choice, setChoice] = useLocalStorage(CHOICE_KEY + itemKey, null, NewThreadChoice);
  // The fallback model gives way to the default once a used-up limit resets.
  const now = useNowAfterDeadlines(
    providers.flatMap((provider) =>
      (provider.usageLimits?.windows ?? []).flatMap((window) =>
        (window.usedPercent ?? 0) >= 100 && window.resetsAt ? [Date.parse(window.resetsAt)] : [],
      ),
    ),
  );
  const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
  const pick = (picked: Omit<BoardNewThreadChoice, "base"> & { readonly baseBranch?: string }) => {
    const { baseBranch, ...rest } = picked;
    const project = scopedProjectKey(scopeProjectRef(environmentId, projectId));
    setChoice((current) => ({
      ...current,
      ...rest,
      ...(baseBranch === undefined ? {} : { base: { project, branch: baseBranch } }),
    }));
  };
  return {
    project,
    providers,
    settings: mergeEnvironmentSettings(settings, clientSettings),
    managedPolicy: config?.managedPolicy,
    scratchWorkspaceRoot: config?.scratchWorkspaceRoot ?? null,
    newThread: config
      ? resolveBoardNewThread(
          {
            environmentId,
            projectId,
            project,
            settings,
            clientSettings,
            providers,
            managedPolicy: config.managedPolicy,
            now,
          },
          choice,
        )
      : null,
    pick,
  };
}
