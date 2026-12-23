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
      description={gt`The Boards found on your connected machines, shown together.`}
      status={
        board.boards.length === 0 ? (
          board.loading ? (
            gt`Looking for Boards…`
          ) : (
            gt`No Boards found. A machine lists its Board folders in ${{ path: BOARD_DECLARATION_PATH }}.`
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
