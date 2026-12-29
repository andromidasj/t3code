import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "~/rpc/atomRegistry";

import { waitingWorkflows, type WorkflowList } from "./spaceWorkflows.logic";
import { onEnvironmentRemoved } from "./environmentRemoved";

const STORAGE_KEY = "t3code:fork:workflow-waits:1";

type SavedWaits = Readonly<Record<string, WorkflowList>>;

const isList = (value: unknown): value is WorkflowList =>
  typeof value === "object" &&
  value !== null &&
  Array.isArray((value as Partial<WorkflowList>).runs) &&
  Array.isArray((value as Partial<WorkflowList>).questions);

function load(): SavedWaits {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof stored !== "object" || stored === null) return {};
    return Object.fromEntries(
      Object.entries(stored).filter((entry): entry is [string, WorkflowList] => isList(entry[1])),
    );
  } catch {
    return {};
  }
}

/** What last waited in each machine's workflows, so one that can't be reached doesn't look done. */
export const savedWorkflowWaitsAtom = Atom.make<SavedWaits>(load()).pipe(Atom.keepAlive);

function write(next: SavedWaits): void {
  appAtomRegistry.set(savedWorkflowWaitsAtom, next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Blocked storage: they last until the app closes.
  }
}

/** Keeps what waits on the machine now; null when it has workflows off. */
export function saveWorkflowWaits(
  environmentId: EnvironmentId,
  snapshot: WorkflowRunsSnapshot | null,
): void {
  const saved = appAtomRegistry.get(savedWorkflowWaitsAtom);
  const waiting = snapshot === null ? null : waitingWorkflows(snapshot);
  if (JSON.stringify(saved[environmentId] ?? null) === JSON.stringify(waiting)) return;
  const { [environmentId]: _was, ...others } = saved;
  write(waiting === null ? others : { ...others, [environmentId]: waiting });
}

onEnvironmentRemoved((environmentId) => saveWorkflowWaits(environmentId, null));
