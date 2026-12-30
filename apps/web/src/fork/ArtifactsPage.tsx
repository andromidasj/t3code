import { Navigate, useNavigate, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useEnvironments } from "~/state/environments";

import { useActiveSpaceViewKey } from "./activeSpace";
import { useArtifactSearch, useArtifactSearchKey } from "./artifactKeys";
import { parseArtifactKey } from "./artifactLinks";
import { ArtifactList } from "./artifactList";
import { ArtifactPanel, useArtifactPanelRef } from "./artifactPanel";
import {
  artifactBotKey,
  artifactBots,
  searchArtifacts,
  seenAtFirst,
  type Artifact,
} from "./artifacts.logic";
import { findArtifact, readArtifacts, refreshArtifacts } from "./artifactsData";
import { useArtifactBot, writeArtifactsSeen } from "./artifactsSeen";
import { ARTIFACTS_PATH } from "./artifactsView";
import { ArtifactGone, ArtifactView } from "./ArtifactView";
import { updateForkSettings, useForkSettings } from "./forkSettings";
import { useArtifacts, useSpaceOfArtifact } from "./useArtifacts";

/**
 * What the Space's bots made, newest change first, or the one the address names in its place. With
 * the Board off there is no way in.
 */
export function ArtifactsPage() {
  const { boardEnabled } = useForkSettings();
  return boardEnabled ? <ShownArtifactsPage /> : <Navigate to="/" replace />;
}

function ShownArtifactsPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const { artifact: openKey, version } = useSearch({ from: "/_chat/artifacts" });
  const { folders, pending, failed, refreshing, seen, artifacts } = useArtifacts();
  const { environments } = useEnvironments();
  const spaceKey = useActiveSpaceViewKey();
  const [savedBot, pickBot] = useArtifactBot(spaceKey);
  const query = useArtifactSearch();
  const panelRef = useArtifactPanelRef();

  // A link can name what its bot saved a moment ago, which the last read doesn't have.
  const [checked, setChecked] = useState(false);
  const opening = useStableCallback(async () => {
    void readArtifacts();
    if (openKey !== undefined) await readArtifacts(parseArtifactKey(openKey)?.environmentId);
    setChecked(true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each machine's index as the page opens; after that they are read in turn
  useEffect(() => void opening(), [opening]);
  const read = folders.filter((folder) => !folder.failed);
  const unlisted = seenAtFirst(seen, read) !== seen;
  const countAsSeen = useStableCallback(() =>
    writeArtifactsSeen((current) => seenAtFirst(current, read)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores in this device's storage that everything a machine had when the page first listed it counts as seen
  useEffect(() => {
    if (unlisted) countAsSeen();
  }, [countAsSeen, unlisted]);

  const bots = artifactBots(artifacts);
  const bot = bots.some((entry) => entry.key === savedBot) ? savedBot : null;
  const found = searchArtifacts(artifacts, query);
  const byBot = (key: string) => found.filter((entry) => artifactBotKey(entry) === key);
  const listed = bot === null ? found : byBot(bot);

  const refresh = () => void refreshArtifacts();
  const shown = findArtifact(folders, openKey ?? null);
  // A version file never changes, so one the last read has can show at once.
  const known = version !== undefined && shown?.versions.some((entry) => entry.n === version);
  const waiting = pending || !(checked || known);
  const open = (entry: Pick<Artifact, "key">, replace = false) =>
    void navigate({ to: ARTIFACTS_PATH, search: { artifact: entry.key }, replace });
  const back = () => void navigate({ to: ARTIFACTS_PATH });
  const mainRef = useRef<HTMLDivElement>(null);
  useArtifactSearchKey(mainRef, openKey === undefined ? null : back);
  // Each one opens in its own Space, as an ask does; a later switch away leaves it open.
  const otherSpace = useSpaceOfArtifact(shown);
  const placed = useRef<string | null>(null);
  const shownKey = shown?.key ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- switches the sidebar, once, to the Space of an artifact a link or address opened
  useEffect(() => {
    if (shownKey === placed.current) return;
    placed.current = shownKey;
    if (otherSpace !== null) updateForkSettings({ activeSpaceId: otherSpace });
  }, [otherSpace, shownKey]);
  const label = gt({
    context: "page of the pages, plans and images bots made",
  })`Artifacts`;
  const machine =
    failed.length === 1
      ? environments.find((entry) => entry.environmentId === failed[0])?.label
      : undefined;
  const failure =
    failed.length === 0
      ? null
      : machine === undefined
        ? gt`Couldn't read some artifacts. The list may be out of date.`
        : gt`Couldn't read the artifacts on ${{ machine }}. The list may be out of date.`;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none [&_button:enabled]:cursor-pointer">
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={mainRef}
          data-artifact-main
          className="@container/artifacts flex min-h-0 min-w-0 flex-1 flex-col bg-background"
        >
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={isElectron}
            className="relative bg-background"
          >
            <WorkspaceBreadcrumb ariaLabel={gt`Artifacts breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">{label}</h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
          </WorkspacePageHeader>
          {openKey === undefined ? (
            <ArtifactList
              key={spaceKey ?? ""}
              label={label}
              artifacts={listed}
              seen={seen}
              query={query}
              filter={{
                bots: bots.map((entry) => ({ ...entry, count: byBot(entry.key).length })),
                everyBot: found.length,
                bot,
                onPick: pickBot,
              }}
              pending={pending}
              failure={failure}
              refreshing={refreshing}
              onOpen={open}
              onRefresh={refresh}
            />
          ) : shown === null || !(checked || known) ? (
            <ArtifactGone
              key={openKey}
              artifactKey={openKey}
              pending={waiting}
              failed={failed}
              onRetry={refresh}
              onBack={back}
            />
          ) : (
            <ArtifactView
              key={shown.key}
              artifact={shown}
              version={version ?? null}
              sequence={listed}
              failed={failed.includes(shown.environmentId)}
              refreshing={refreshing}
              onRetry={refresh}
              panelRef={panelRef}
              onOpen={(entry) => open(entry, true)}
              onBack={back}
            />
          )}
        </div>
        {panelRef === null || shown === null ? null : <ArtifactPanel hostRef={panelRef} />}
      </div>
    </SidebarInset>
  );
}
