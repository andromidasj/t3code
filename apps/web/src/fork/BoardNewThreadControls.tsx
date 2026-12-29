import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import {
  createModelSelection,
  pickModelSelection,
  resolveSelectableModel,
  withImplicitFastModeDefault,
} from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";

import {
  offersWorkspaceModes,
  resolveDefaultWorktreeBaseBranch,
} from "~/components/BranchToolbar.logic";
import { BranchToolbarEnvModeSelector } from "~/components/BranchToolbarEnvModeSelector";
import { recallCheckoutIsRepo } from "~/components/ChatView.logic";
import {
  ComposerEffortColumn,
  ComposerPickerFooter,
  describeComposerEffort,
} from "~/components/chat/ComposerModelEffort";
import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import {
  resolveCompatibleRuntimeMode,
  resolveRuntimeModeOptions,
} from "~/components/chat/runtimeModeConfig";
import type { TraitsSelectionInput } from "~/components/chat/TraitsPicker";
import { ComposerContextPermissions } from "~/components/ComposerContextPermissions";
import { WorktreeBaseBranchPicker } from "~/components/WorktreeBaseBranchPicker";
import { ComposerHandleContext } from "~/composerHandleContext";
import { useWorktreeRepositoryChoices } from "~/hooks/useWorktreeRepositoryChoices";
import { getAppModelOptionsForInstance, getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { getProviderModelCapabilities, isRuntimeModelDefaultAlias } from "~/providerModels";
import { usePaginatedBranches } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { runtimeModeLimitsTarget, useProviderRuntimeModeLimits } from "~/state/runtimeModeLimits";
import { vcsEnvironment } from "~/state/vcs";

import { useBoardNewThread } from "./boardNewThread";

/**
 * The chat composer's own controls for the thread an ask's answer starts: model and effort,
 * permissions, and where it works. Their labels fold to icons in a narrow row.
 */
export function BoardNewThreadControls(props: {
  itemKey: string;
  environmentId: EnvironmentId;
  projectId: ProjectId;
}) {
  const { itemKey, environmentId, projectId } = props;
  const messages = useMessages();
  const navigate = useNavigate();
  const { newThread, pick, project, providers, settings, managedPolicy, scratchWorkspaceRoot } =
    useBoardNewThread(itemKey, environmentId, projectId);
  const cwd = project?.workspaceRoot ?? null;
  const limits = useProviderRuntimeModeLimits(
    runtimeModeLimitsTarget(environmentId, newThread?.modelSelection.instanceId, cwd),
  );
  const status = useEnvironmentQuery(
    cwd === null ? null : vcsEnvironment.status({ environmentId, input: { cwd } }),
  );
  const isGitRepo = status.data?.isRepo ?? recallCheckoutIsRepo(environmentId, cwd) ?? true;
  const { tracksGitRepositories } = useWorktreeRepositoryChoices(project);
  const workspaceOffered =
    project !== null &&
    offersWorkspaceModes({
      isScratchProject: isScratchProject(project, scratchWorkspaceRoot),
      isGitRepo,
      tracksGitRepositories,
    });
  const worktree = workspaceOffered ? (newThread?.worktree ?? null) : null;
  const branches = usePaginatedBranches(
    {
      environmentId,
      cwd: worktree !== null && isGitRepo && worktree.baseBranch === null ? cwd : null,
      query: "",
    },
    messages,
  );
  if (newThread === null) return null;

  const { modelSelection, runtimeMode } = newThread;
  const { instanceId, model } = modelSelection;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  // The picker names its first model for one it doesn't list, so the model that is sent is always
  // listed: hidden, saved under an alias, or gone from the catalog.
  const listedModel =
    (entry && resolveSelectableModel(entry.driverKind, model, entry.models)) ?? model;
  const modelOptions = new Map(getCustomModelOptionsByInstance(settings, providers));
  if (entry) {
    const options = getAppModelOptionsForInstance(settings, entry, listedModel, {
      keepHiddenSelection: true,
    });
    const listed =
      isRuntimeModelDefaultAlias(entry.driverKind, listedModel) ||
      options.some((option) => option.slug === listedModel);
    modelOptions.set(
      instanceId,
      listed
        ? options
        : [
            ...options,
            { slug: listedModel, name: listedModel, isCustom: false, isUnavailable: true },
          ],
    );
  }
  const traits: TraitsSelectionInput | null = entry
    ? {
        provider: entry.driverKind,
        instanceId,
        models: entry.models,
        model,
        modelOptions: withImplicitFastModeDefault(
          getProviderModelCapabilities(entry.models, model, entry.driverKind),
          modelSelection.options,
        ),
        // That effort is a word in the prompt, which an answer button doesn't have.
        allowPromptInjectedEffort: false,
        onModelOptionsChange: (options) =>
          pick({ modelSelection: createModelSelection(instanceId, model, options) }),
      }
    : null;
  const effort = describeComposerEffort(traits, settings.effortDisplay, "xs", messages);
  const supportedModes = entry?.snapshot.supportedRuntimeModes;
  const { mode, modes } = resolveCompatibleRuntimeMode(runtimeMode, supportedModes);
  const projectKey = scopedProjectKey(scopeProjectRef(environmentId, projectId));
  const setRuntimeMode = (next: RuntimeMode) => pick({ runtimeMode: next });

  return (
    // The controls hand focus back to themselves, not to the chat the Board sits beside.
    <ComposerHandleContext value={null}>
      <div
        data-board-new-thread
        className="flex min-w-0 max-w-full items-center gap-0.5 @max-lg/answer-route:[&_[data-composer-label]]:hidden @max-sm/answer-route:shrink-0"
      >
        <ProviderModelPicker
          environmentId={environmentId}
          workspaceCwd={cwd}
          activeInstanceId={instanceId}
          model={listedModel}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={modelOptions}
          size="xs"
          popupAlign="start"
          triggerClassName="group/model-trigger min-w-13 @max-sm/answer-route:max-w-20 data-popup-open:bg-accent data-popup-open:text-foreground"
          triggerSuffix={effort.suffix}
          triggerDetail={effort.detail}
          effortColumn={<ComposerEffortColumn traits={traits} />}
          footer={
            <ComposerPickerFooter
              traits={traits}
              runtimeMode={mode}
              runtimeModeOptions={resolveRuntimeModeOptions(modes, managedPolicy, messages, limits)}
              onRuntimeModeChange={setRuntimeMode}
            />
          }
          onOpenProviderSetup={(setupInstanceId) =>
            void navigate({
              to: "/settings/providers",
              search: { environmentId, instanceId: setupInstanceId },
            })
          }
          onInstanceModelChange={(nextInstanceId, nextModel) =>
            pick({ modelSelection: pickModelSelection(modelSelection, nextInstanceId, nextModel) })
          }
        />
        <ComposerContextPermissions
          environmentId={environmentId}
          runtimeMode={runtimeMode}
          supportedRuntimeModes={supportedModes}
          instanceId={instanceId}
          cwd={cwd}
          onRuntimeModeChange={setRuntimeMode}
          showShortcut={false}
        />
        {workspaceOffered ? (
          <BranchToolbarEnvModeSelector
            envLocked={false}
            effectiveEnvMode={worktree === null ? "local" : "worktree"}
            activeWorktreePath={null}
            onEnvModeChange={(envMode) => pick({ worktree: envMode === "worktree" })}
            showShortcut={false}
          />
        ) : null}
        {worktree !== null && isGitRepo ? (
          <WorktreeBaseBranchPicker
            key={projectKey}
            composer
            environmentId={environmentId}
            cwd={cwd}
            value={worktree.baseBranch ?? resolveDefaultWorktreeBaseBranch(branches.refs) ?? ""}
            onValueChange={(branch) => pick({ base: { project: projectKey, branch } })}
            startFromOrigin={worktree.startFromOrigin}
            onStartFromOriginChange={(startFromOrigin) => pick({ startFromOrigin })}
          />
        ) : null}
      </div>
    </ComposerHandleContext>
  );
}
