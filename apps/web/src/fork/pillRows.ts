import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";

import { isRequestCard } from "./PillRequestLine";

/**
 * The rows the status pill reads, request cards and errors, held while they stay the same: reading
 * every row would render the whole chat for each tool call (see threadSelections).
 */
export const selectPillRows = (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
  rows.filter(({ item }) => item.type === "error" || isRequestCard(item));
