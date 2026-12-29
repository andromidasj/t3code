import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { inboxThreadRequest, type InboxRequestKind } from "./inbox.logic";
import { sidebarThreadKey } from "./sidebarHierarchy";

/** A request of a thread under the open one. */
export interface CrewRequest {
  /** Its thread and its own id, so an answered one is never mistaken for the next. */
  readonly id: string;
  readonly thread: EnvironmentThreadShell;
  readonly kind: InboxRequestKind;
  readonly requestId: string | null;
}

/** The requests waiting among `threads`, oldest first, each once. */
export function crewRequests(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<CrewRequest> {
  const found = new Map<string, CrewRequest & { readonly at: number }>();
  for (const thread of threads) {
    const request = inboxThreadRequest(thread);
    if (request === null) continue;
    const id = `${sidebarThreadKey(thread)}:${request.id}`;
    const at = Date.parse(request.at ?? "") || 0;
    found.set(id, { id, thread, kind: request.kind, requestId: request.requestId, at });
  }
  return [...found.values()]
    .toSorted((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
    .map(({ at: _, ...request }) => request);
}

/** Which request the card shows: the one it named, and where that sat. */
export interface CrewRequestPlace {
  readonly id: string | null;
  readonly index: number;
}

/**
 * The place to show now. The card stays on its request while others come and go; once that one is
 * answered, here or anywhere, the one that took its place shows.
 */
export function crewRequestPlace(
  requests: ReadonlyArray<CrewRequest>,
  shown: CrewRequestPlace,
): CrewRequestPlace {
  const held = requests.findIndex((request) => request.id === shown.id);
  const index = held >= 0 ? held : Math.max(0, Math.min(shown.index, requests.length - 1));
  const id = requests[index]?.id ?? null;
  return id === shown.id && index === shown.index ? shown : { id, index };
}
