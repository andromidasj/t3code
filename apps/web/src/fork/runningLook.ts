import { resolveThreadStatusPill } from "~/components/Sidebar.logic";

const running = resolveThreadStatusPill({
  thread: {
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    interactionMode: "default",
    latestRun: null,
    runtime: null,
    remoteWorking: true,
  },
});

/** The app's "Working" text color, which every fork surface showing something running uses. */
export const RUNNING_TEXT_CLASS = running?.colorClass;
/** The same color as a dot's fill. */
export const RUNNING_DOT_CLASS = running?.dotClass;
