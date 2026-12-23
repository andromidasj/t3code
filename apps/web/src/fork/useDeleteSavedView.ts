import { useGT } from "gt-react";

import { readForkSettings, updateForkSettings, type SidebarFilterPreset } from "./forkSettings";
import { removeSidebarFilterPreset, restoreSidebarFilterPreset } from "./sidebarHierarchy";
import { toastDeleted } from "./toastDeleted";

/** Deletes a saved view, with a toast that offers Undo; the sidebar and Settings both do it. */
export function useDeleteSavedView() {
  const gt = useGT();
  return ({ id, name }: SidebarFilterPreset) => {
    const before = readForkSettings().sidebarFilterPresets;
    updateForkSettings({ sidebarFilterPresets: removeSidebarFilterPreset(before, id) });
    toastDeleted({
      title: gt`Deleted the ${{ view: name }} view`,
      undoLabel: gt`Undo`,
      undo: () =>
        updateForkSettings({
          sidebarFilterPresets: restoreSidebarFilterPreset(
            readForkSettings().sidebarFilterPresets,
            before,
            id,
          ),
        }),
    });
  };
}
