import { useGT } from "gt-react";

import { SettingsRow } from "~/components/settings/settingsLayout";

import { useBoardData } from "./boardData";
import { BOARD_DECLARATION_PATH } from "./boardDiscovery";
import { parseBoardFile } from "./boardSource";

/** Read-only: the Boards the connected environments declare, which this client shows merged. */
export function BoardSourcesStatus() {
  const gt = useGT();
  const board = useBoardData(true);
  return (
    <SettingsRow
      devicePreference
      title={gt`Board sources`}
      description={gt`Every connected environment that declares a Board folder in ${{ path: BOARD_DECLARATION_PATH }} shows its Board here; board.py writes that file on each build.`}
      status={
        board.boards.length === 0 ? (
          board.loading ? (
            gt`Looking for Boards…`
          ) : (
            gt`No connected environment declares a Board.`
          )
        ) : (
          <ul className="flex flex-col gap-0.5">
            {board.boards.map((entry) => (
              <li key={entry.source} className="break-all">
                <span className="font-medium">{entry.environmentLabel}</span>
                {" · "}
                {parseBoardFile(entry.source)?.folder ?? entry.source}
                {entry.legacy ? ` · ${gt`saved on this device`}` : ""}
                {entry.error === null ? null : (
                  <span className="text-destructive-foreground"> · {entry.error}</span>
                )}
              </li>
            ))}
          </ul>
        )
      }
    />
  );
}
