import type { ScopedThreadRef } from "@t3tools/contracts";

import { useProjects, useVisibleThreadShells } from "~/state/entities";

import { findThreadDesk } from "./board.logic";
import { matchComposerBoardItems, type ComposerBoardItemMention } from "./boardLinks";
import { useAnsweredBoardData } from "./boardSentAnswers";
import { useForkSettings } from "./forkSettings";

/**
 * The `$` menu's open items from the thread's own desk, while that menu is open (`query` null
 * while it is closed). Null when the thread has no desk or the Board is off, so `$` lists skills.
 */
export function useComposerBoardItemMentions(
  query: string | null,
  threadRef: ScopedThreadRef | null,
): ReadonlyArray<ComposerBoardItemMention> | null {
  const { boardEnabled, boardUrl } = useForkSettings();
  const active = query !== null && threadRef !== null && boardEnabled;
  const board = useAnsweredBoardData(active ? boardUrl : "");
  const projects = useProjects();
  const threads = useVisibleThreadShells(active);
  if (!active) return null;
  const desk = findThreadDesk(board.data, projects, threads, threadRef);
  if (desk === null) return null;
  return matchComposerBoardItems({ data: board.data, deskSlug: desk.slug, query });
}
