import { useEffect } from "react";

import { useUiStateStore } from "~/uiStateStore";

import { SettleWhenDone } from "./SettleWhenDoneWatcher";
import { ThreadsInboxSync } from "./ThreadsInboxSync";

/** Fork behavior that runs whatever shows: lanes that settle once done, and what waits on the user. */
export function ForkBootstrap() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the project and machine filter upstream's menu saved, which Spaces replace and nothing here could undo
  useEffect(() => {
    const { sidebarProjectScopeKeys, sidebarExcludedEnvironmentIds } = useUiStateStore.getState();
    if (sidebarProjectScopeKeys.length === 0 && sidebarExcludedEnvironmentIds.length === 0) return;
    useUiStateStore.setState({ sidebarProjectScopeKeys: [], sidebarExcludedEnvironmentIds: [] });
  }, []);
  return (
    <>
      <SettleWhenDone />
      <ThreadsInboxSync />
    </>
  );
}
