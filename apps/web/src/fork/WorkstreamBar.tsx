import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { ArrowLeftIcon, ListTreeIcon } from "lucide-react";
import { Fragment, useEffect } from "react";

import { Button } from "~/components/ui/button";
import { useThreadActions } from "~/hooks/useThreadActions";
import { cn } from "~/lib/utils";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";

import { publishCrew } from "./crewPresence";
import { InboxDetailBar } from "./InboxDetailToolbar";
import { inboxThreadTitle } from "./InboxSidebar";
import { useOpenThread } from "./useInbox";
import { useCrew, useThreadAbove, useWorkRules } from "./useWorkstreams";
import { useWorkCounts, useWorkLabel, WORK_TEXT_CLASS, WorkDot } from "./workLook";
import { WORK_STATES, workThread } from "./workstreams.logic";

/**
 * Over a chat that is part of an effort: the way back to the thread it works for, and how the
 * threads under it stand, which opens the Crew tab. Nothing over any other thread.
 */
export function WorkstreamBar(props: {
  readonly threadRef: ScopedThreadRef;
  /** An Inbox bar is over the chat already, so only the Crew tab is kept up to date. */
  readonly covered: boolean;
  readonly onOpenCrew: () => void;
}) {
  const gt = useGT();
  const { threadRef } = props;
  const key = scopedThreadKey(threadRef);
  const crew = useCrew(key);
  const above = useThreadAbove(key);
  const { environments } = useEnvironments();
  const openThread = useOpenThread();
  const { settleThread } = useThreadActions();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const words = useWorkCounts();
  const label = useWorkLabel();
  const rules = useWorkRules();
  const shell = useQuietThreadShell(threadRef);
  const panel = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, threadRef),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the chat view through the store how the crew stands, so it needn't render with every thread the app holds
  useEffect(() => publishCrew(key, crew), [key, crew]);
  const members = [...crew.crew, ...crew.putAway];
  if (props.covered || (above === null && members.length === 0)) return null;
  const crewShown =
    panel.isOpen &&
    panel.surfaces.some(
      (surface) => surface.id === panel.activeSurfaceId && surface.kind === "subagents",
    );
  const facts = WORK_STATES.flatMap((state) => {
    const count = members.filter((member) => member.state === state).length;
    return count === 0 ? [] : [{ state, text: words(state, count) }];
  });
  const title = above === null ? "" : inboxThreadTitle(above.title, gt);
  const machine =
    above === null || above.environmentId === threadRef.environmentId
      ? null
      : environments.find((entry) => entry.environmentId === above.environmentId)?.label;
  const own = above === null || shell === null ? null : workThread(shell, rules);
  return (
    <InboxDetailBar
      data-workstream-bar
      back={null}
      steps={
        above === null ? null : (
          <span className="flex min-w-0 items-center gap-1.5">
            <Button
              size="xs"
              variant="ghost-muted"
              className="min-w-0 shrink"
              aria-label={gt`Back to ${{ title }}`}
              onClick={() =>
                void openThread({ environmentId: above.environmentId, threadId: above.id })
              }
            >
              <ArrowLeftIcon />
              <span className="min-w-0 truncate">{title}</span>
            </Button>
            {machine === null || machine === undefined ? null : (
              <span className="max-w-32 shrink-0 truncate text-2xs text-muted-foreground">
                {machine}
              </span>
            )}
          </span>
        )
      }
    >
      {own === null || own.state === "done" ? null : (
        <span className="flex shrink-0 items-center gap-1.5 px-2 text-2xs">
          <WorkDot state={own.state} />
          <span className={WORK_TEXT_CLASS[own.state]}>{label(own)}</span>
        </span>
      )}
      {/* A failure stands until the lane runs again, which the composer does, or is settled. */}
      {own?.state !== "failed" || own.offline || !canOperate ? null : (
        <Button size="xs" variant="outline" onClick={() => void settleThread(threadRef)}>
          {gt({ context: "puts a finished thread away" })`Settle`}
        </Button>
      )}
      {members.length === 0 ? null : (
        <Button
          size="xs"
          variant="ghost-muted"
          aria-pressed={crewShown}
          data-pressed={crewShown ? "" : undefined}
          onClick={() => {
            if (crewShown) useRightPanelStore.getState().close(threadRef);
            else props.onOpenCrew();
          }}
        >
          <ListTreeIcon />
          {gt({ context: "the threads working for this one" })`Crew`}
          <span className="font-normal text-2xs">
            {facts.map(({ state, text }, index) => (
              <Fragment key={state}>
                {index === 0 ? null : <span aria-hidden> · </span>}
                <span className={cn("tabular-nums", WORK_TEXT_CLASS[state])}>{text}</span>
              </Fragment>
            ))}
          </span>
        </Button>
      )}
    </InboxDetailBar>
  );
}
