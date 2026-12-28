import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { orchestrationEnvironment } from "~/state/orchestration";
import { environmentThreadShells } from "~/state/threads";

import { boardLinkThreadIds, type BoardLinkRef, type FindBoardThread } from "./boardAnswer.logic";

const refKey = (ref: BoardLinkRef) => JSON.stringify([ref.environmentId, ref.threadId]);

/**
 * FindBoardThread for one ref: by the threads this client lists, else by asking its machine, which
 * also knows the settled ones the client leaves out. An archived one takes no messages, so it
 * counts as gone. A machine that can't be asked leaves it unknown, so an answer never moves
 * because of a lost connection.
 */
const boardThreadAtom = Atom.family((key: string) => {
  const [environment, writtenId] = JSON.parse(key) as [string, string];
  const environmentId = EnvironmentId.make(environment);
  const threadIds = boardLinkThreadIds(writtenId).map((id) => ThreadId.make(id));
  return Atom.make((get): string | null | undefined => {
    const listed = threadIds.find(
      (id) =>
        get(environmentThreadShells.threadShellAtom(scopeThreadRef(environmentId, id))) !== null,
    );
    if (listed !== undefined) return listed;
    const found = get(
      orchestrationEnvironment.threadLinkMetadata({ environmentId, input: { threadIds } }),
    );
    // Read with the lookup above, not after it, so neither drops the other between their answers.
    const archived = get(
      orchestrationEnvironment.archivedShellSnapshot({ environmentId, input: {} }),
    );
    if (!AsyncResult.isSuccess(found)) return undefined;
    const threadId = threadIds.find((id) => found.value[id] !== undefined);
    if (threadId === undefined) return null;
    return AsyncResult.isSuccess(archived) &&
      archived.value.threads.some((thread) => thread.id === threadId)
      ? null
      : threadId;
  }).pipe(Atom.setIdleTTL("5 minutes"), Atom.withLabel(`board-thread:${key}`));
});

/** FindBoardThread as known now, for a check outside React. */
export const readBoardThread: FindBoardThread = (ref) =>
  appAtomRegistry.get(boardThreadAtom(refKey(ref)));

/** How long an ask waits to open while its machine says whether its thread is there. */
const OPEN_LOOKUP_MS = 1_000;

/** Waits until every ref's thread is known, or not for long. */
export function boardThreadsKnown(refs: ReadonlyArray<BoardLinkRef | null>): Promise<void> | null {
  const unknown = refs.filter((ref) => ref !== null && readBoardThread(ref) === undefined);
  if (unknown.length === 0) return null;
  return new Promise((resolve) => {
    const stops: Array<() => void> = [];
    const end = () => {
      for (const stop of stops.splice(0)) stop();
      resolve();
    };
    const check = () => {
      if (unknown.every((ref) => ref === null || readBoardThread(ref) !== undefined)) end();
    };
    const timer = setTimeout(end, OPEN_LOOKUP_MS);
    stops.push(() => clearTimeout(timer));
    for (const ref of unknown) {
      if (ref !== null) stops.push(appAtomRegistry.subscribe(boardThreadAtom(refKey(ref)), check));
    }
    check();
  });
}

/** Several refs' threads as one string, so a reader renders only when one of them changes. */
const boardThreadsAtom = Atom.family((keys: string) =>
  Atom.make((get) =>
    JSON.stringify(
      (JSON.parse(keys) as ReadonlyArray<string>).flatMap((key) => {
        const thread = get(boardThreadAtom(key));
        return thread === undefined ? [] : [[key, thread]];
      }),
    ),
  ),
);

/** FindBoardThread for `refs`, looked up while mounted and current as they come and go. */
export function useBoardThreads(refs: ReadonlyArray<BoardLinkRef | null>): FindBoardThread {
  const keys = [...new Set(refs.flatMap((ref) => (ref === null ? [] : [refKey(ref)])))].sort();
  const known = useAtomValue(boardThreadsAtom(JSON.stringify(keys)));
  const threads = new Map(JSON.parse(known) as ReadonlyArray<[string, string | null]>);
  return (ref) => threads.get(refKey(ref));
}
