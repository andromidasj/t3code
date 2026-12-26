import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  clampManagedRuntimeMode,
  type ManagedPolicySummary,
} from "@t3tools/contracts/managedPolicy";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { createModelSelection } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";

import { getComposerProviderState } from "~/components/chat/composerProviderState";
import { resolveCompatibleRuntimeMode } from "~/components/chat/runtimeModeConfig";
import { useNowAfterDeadlines } from "~/hooks/useDeadline";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { readEnvironmentSettings, useEnvironmentSettings } from "~/hooks/useSettings";
import { getAppModelOptionsForInstance } from "~/modelSelection";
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
  readonly settings: UnifiedSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly managedPolicy: ManagedPolicySummary | undefined;
  readonly now: number;
}

/**
 * What an ask's new thread starts with: the project's defaults, as the New thread button picks
 * them, under the ask's own choice. A picked model, option or permission the project's machine
 * doesn't offer gives way to the default. Null when there is no model to start with.
 */
function resolveBoardNewThread(
  facts: NewThreadFacts,
  choice: BoardNewThreadChoice | null,
): BoardNewThread | null {
  const { environmentId, projectId, providers, settings } = facts;
  const resolved = resolveProjectSettings(settings, projectId, facts.project ?? undefined).settings;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const { selection: defaultSelection } = resolveNewThreadModelSelection({
    defaultSelection:
      resolved.defaultModelSelection ??
      resolveProjectDefaultProviderModelSelection(providers, settings, projectId),
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId,
    now: facts.now,
  });
  const picked = choice?.modelSelection;
  const pickedEntry = entries.find((entry) => entry.instanceId === picked?.instanceId);
  // The default model may be hidden or an alias, which the list of models leaves out.
  const pickedOffered =
    pickedEntry?.enabled === true &&
    pickedEntry.isAvailable &&
    ((picked?.instanceId === defaultSelection?.instanceId &&
      picked?.model === defaultSelection?.model) ||
      getAppModelOptionsForInstance(settings, pickedEntry).some(
        (option) => option.slug === picked?.model,
      ));
  const modelSelection =
    picked && pickedOffered
      ? createModelSelection(
          picked.instanceId,
          picked.model,
          getComposerProviderState({
            provider: pickedEntry.driverKind,
            model: picked.model,
            models: pickedEntry.models,
            modelOptions: picked.options,
          }).modelOptionsForDispatch,
        )
      : defaultSelection;
  if (!modelSelection) return null;
  const modes = entries.find((entry) => entry.instanceId === modelSelection.instanceId)?.snapshot
    .supportedRuntimeModes;
  const mode = choice?.runtimeMode;
  const modeOffered =
    mode !== undefined &&
    resolveCompatibleRuntimeMode(mode, modes).mode === mode &&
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
      settings: readEnvironmentSettings(environmentId),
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
  const settings = useEnvironmentSettings(environmentId);
  const [choice, setChoice] = useLocalStorage(CHOICE_KEY + itemKey, null, NewThreadChoice);
  // The fallback model gives way to the default once a used-up limit resets.
  const now = useNowAfterDeadlines(
    providers.flatMap((provider) =>
      (provider.usageLimits?.windows ?? []).flatMap((window) =>
        (window.usedPercent ?? 0) >= 100 && window.resetsAt ? [Date.parse(window.resetsAt)] : [],
      ),
    ),
  );
  const pick = (picked: BoardNewThreadChoice) =>
    setChoice((current) => ({ ...current, ...picked }));
  return {
    project,
    providers,
    settings,
    managedPolicy: config?.managedPolicy,
    scratchWorkspaceRoot: config?.scratchWorkspaceRoot ?? null,
    newThread: config
      ? resolveBoardNewThread(
          {
            environmentId,
            projectId,
            project,
            settings,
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
