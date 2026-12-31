import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import {
  ARTIFACT_PANEL_THREAD_ID,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";

const BOTS = EnvironmentId.make("bots");
const DEV = EnvironmentId.make("dev");

/** A reload: the saved panel read back, through the storage migration when `migrate`. */
async function reload(migrate: boolean) {
  const { storage, name, version } = useRightPanelStore.persist.getOptions();
  const persisted = await storage!.getItem(name!);
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  await storage!.setItem(name!, migrate ? { ...persisted!, version: version! - 1 } : persisted!);
  await useRightPanelStore.persist.rehydrate();
}

it("keeps the machine an artifact's file is on, after a reload too, apart from another's", async () => {
  const host = scopeThreadRef(DEV, ARTIFACT_PANEL_THREAD_ID);
  const root = "/home/me/desks/eng";
  const { openFile } = useRightPanelStore.getState();
  openFile(host, `${root}/notes/plan.md`, 3, "kept", { environmentId: BOTS, root });
  openFile(host, `${root}/notes/plan.md`, undefined, "kept", { environmentId: DEV, root });
  const owned = () =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, host).surfaces.map(
      (surface) => (surface.kind === "file" ? [surface.id, surface.owner] : null),
    );
  const expected = [
    [`file:bots:${root}/notes/plan.md`, { environmentId: BOTS, root }],
    [`file:dev:${root}/notes/plan.md`, { environmentId: DEV, root }],
  ];
  expect(owned()).toEqual(expected);
  await reload(false);
  expect(owned()).toEqual(expected);
  await reload(true);
  expect(owned()).toEqual(expected);
});
