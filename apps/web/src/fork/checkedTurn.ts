import { type StartThreadTurnInput, startThreadTurn } from "@t3tools/client-runtime/operations";
import {
  createEnvironmentCommand,
  provideAtomRuntime,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { ThreadCommandQueue } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "~/connection/runtime";

interface CheckedTurn {
  readonly turn: StartThreadTurnInput;
  /** Whether the message may still go out. */
  readonly check: () => Promise<boolean>;
}

const checkThenStart = createEnvironmentCommand(connectionAtomRuntime, {
  label: "fork:thread:checked-turn",
  execute: ({ turn, check }: CheckedTurn) =>
    Effect.promise(check).pipe(
      Effect.flatMap((goes) =>
        goes ? startThreadTurn(turn).pipe(Effect.as(true)) : Effect.succeed(false),
      ),
    ),
});

/**
 * Sends a message whose check runs once the thread's earlier commands are done, so it can't grow
 * old behind them. Succeeds with whether the message went out.
 */
export const startCheckedTurn: AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: CheckedTurn },
  boolean,
  unknown
> = {
  label: checkThenStart.label,
  run: (registry, target) =>
    ThreadCommandQueue.ThreadCommandQueue.use((queue) =>
      queue.serial(
        { environmentId: target.environmentId, threadId: target.input.turn.threadId },
        checkThenStart.run(registry, target),
      ),
    ).pipe(provideAtomRuntime(registry, connectionAtomRuntime)),
};
