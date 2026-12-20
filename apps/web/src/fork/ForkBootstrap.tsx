import { useBoardEnvironment, useHomeOnLaunch } from "./boardSource";
import { isMacPlatform } from "@t3tools/shared/keybindingMatching";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useLayoutEffect } from "react";

import {
  BOARD_PATH,
  startBoardReturnTracking,
  useBoardDestination,
  useToggleBoard,
} from "./boardNavigation";
import { isBoardShortcut, isHomeShortcut } from "./boardShortcut";
import { readForkSettings } from "./forkSettings";
import { isBoardPagesMode, readBoardPagesMode, startSidebarViewTracking } from "./inboxView";
import { SettleWhenDone } from "./SettleWhenDoneWatcher";
import { useComposerProjectMentionRegistrySync } from "./useComposerProjectMentions";

// Once per app session: leaving the Board and coming back to "/" must not redirect again.
let launchHandled = false;

/**
 * Fork behavior that needs the router: the Board and Home shortcuts, opening the Board (or Home)
 * on launch (none of them in Inbox mode, which has neither), remembering where the Board's Back
 * button returns to and each Space's last Inbox place and thread, the project names `@` mentions chip, and background lanes that settle once
 * they finish.
 */
export function ForkBootstrap() {
  const navigate = useNavigate();
  const router = useRouter();
  const toggleBoard = useToggleBoard(router);
  const open = useBoardDestination();
  const [homeOnLaunch] = useHomeOnLaunch();
  const [boardEnvironment] = useBoardEnvironment();
  useComposerProjectMentionRegistrySync();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to router navigation to remember the Board's return page
  useEffect(() => startBoardReturnTracking(router), [router]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to router navigation to keep each Space's last Inbox place and thread for the Inbox | Threads switch
  useEffect(() => startSidebarViewTracking(router), [router]);

  // A layout effect, so it runs before the index page's own effect starts a draft thread there.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- redirects the first landing on "/" to the Board when this Mac asks for it
  useLayoutEffect(() => {
    if (launchHandled) return;
    launchHandled = true;
    const settings = readForkSettings();
    if (!isBoardPagesMode(settings) || !settings.openBoardOnLaunch) return;
    if (router.state.location.pathname !== "/") return;
    void navigate({
      to: BOARD_PATH,
      replace: true,
      search: homeOnLaunch
        ? { boardView: "home", boardEnvironment: boardEnvironment || undefined }
        : {},
    });
  }, [navigate, router, homeOnLaunch, boardEnvironment]);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return;
    const mac = isMacPlatform(navigator.platform);
    const home = isHomeShortcut(event, mac);
    if (!home && !isBoardShortcut(event, mac)) return;
    if (!readBoardPagesMode()) return;
    event.preventDefault();
    event.stopPropagation();
    if (home) void open("home");
    else toggleBoard();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the window Board shortcut
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return <SettleWhenDone />;
}
