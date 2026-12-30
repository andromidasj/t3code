import { Navigate, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  FileTextIcon,
  ImageIcon,
  LayersIcon,
  PanelsTopLeftIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import { Badge } from "~/components/ui/badge";
import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useEnvironments } from "~/state/environments";

import {
  artifactDesk,
  artifactNews,
  latestVersion,
  searchArtifacts,
  seenAtFirst,
  type Artifact,
  type ArtifactKind,
  type ArtifactsSeen,
} from "./artifacts.logic";
import { parseArtifactKey } from "./artifactLinks";
import { findArtifact, readArtifacts } from "./artifactsData";
import { writeArtifactsSeen } from "./artifactsSeen";
import { ARTIFACTS_PATH } from "./artifactsView";
import { ArtifactGone, ArtifactView } from "./ArtifactView";
import { BoardRefreshStatus } from "./boardPanels";
import { updateForkSettings, useForkSettings } from "./forkSettings";
import { NO_INBOX_FILTER } from "./inbox.logic";
import { ListFilterMenu, ListFilterPills } from "./InboxFilterMenu";
import { InboxListRow, InboxRowLines, InboxRows, InboxRowStatus, UnreadMark } from "./InboxListRow";
import { InboxEmpty, InboxListBody, InboxReadFailed, useInboxListProps } from "./InboxListShell";
import { InboxRightPanel, useInboxPanelRef } from "./InboxRightPanel";
import {
  focusInboxSearch,
  InboxSearchField,
  InboxSearchQuery,
  useInboxSearch,
} from "./inboxSearch";
import { inboxKeyActs } from "./inboxKeys";
import { matchesInboxShortcut } from "./inboxShortcuts.logic";
import { inboxSearchKey, setInboxSearch } from "./inboxUiStore";
import { focusInboxList, inboxFirstRow, useInboxFilter } from "./inboxView";
import { useActiveSpaceViewKey } from "./activeSpace";
import { spaceTintColor } from "./spaceLook";
import { resolveSpaces } from "./spaces.logic";
import { useArtifacts } from "./useArtifacts";
import { useSpaceOfDesk } from "./useSpaceScope";

const KIND_GLYPHS: Readonly<Record<ArtifactKind, LucideIcon>> = {
  html: PanelsTopLeftIcon,
  md: FileTextIcon,
  image: ImageIcon,
};

/**
 * What the Space's bots made, newest change first, or the one the address names in its place, in
 * the Inbox page's shell. With the Board off there is nothing to read it from.
 */
export function ArtifactsPage() {
  const { boardEnabled } = useForkSettings();
  return boardEnabled ? <ShownArtifactsPage /> : <Navigate to="/" replace />;
}

function ShownArtifactsPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const { artifact: openKey, version } = useSearch({ from: "/_chat/artifacts" });
  const { board, folders, pending, seen, data, artifacts } = useArtifacts();
  const { environments } = useEnvironments();
  const spaceKey = useActiveSpaceViewKey();
  const [filter, setFilter] = useInboxFilter(spaceKey, "artifacts");
  const query = useInboxSearch("artifacts");
  const panelRef = useInboxPanelRef();

  // A link can name what its bot saved a moment ago, which the last read doesn't have.
  const [checked, setChecked] = useState(false);
  const opening = useStableCallback(async () => {
    void readArtifacts();
    if (openKey !== undefined) await readArtifacts(parseArtifactKey(openKey)?.environmentId);
    setChecked(true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each machine's index as the page opens; after that they follow the Board's reads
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

  const deskOf = new Map(artifacts.map((entry) => [entry.key, artifactDesk(entry, data)?.slug]));
  const made = new Set(deskOf.values());
  const desks = (data?.desks ?? []).filter((entry) => made.has(entry.slug));
  const desk = desks.find((entry) => entry.slug === filter.desk)?.slug ?? null;
  const found = searchArtifacts(artifacts, query ?? "");
  const ofDesk = (slug: string) => found.filter((entry) => deskOf.get(entry.key) === slug);
  const listed = desk === null ? found : ofDesk(desk);
  const filterProps = {
    filter: { ...filter, desk },
    desks,
    facets: {
      desks: desks.map((entry) => ({ desk: entry, count: ofDesk(entry.slug).length })),
      domains: [],
      labels: [],
      everyDesk: found.length,
    },
    onChange: setFilter,
  };

  const failed = [
    ...new Set([
      ...board.failed,
      ...folders.filter((folder) => folder.failed).map((folder) => folder.environmentId),
    ]),
  ];
  const machineOf = (environmentId: string) =>
    environments.find((entry) => entry.environmentId === environmentId)?.label ?? "";
  const refresh = () => {
    board.refresh();
    void readArtifacts();
  };
  const connectBoard = () => void navigate({ to: "/settings/labs" });
  const shown = findArtifact(folders, openKey ?? null);
  // A version file never changes, so one the last read has can show at once.
  const known = version !== undefined && shown?.versions.some((entry) => entry.n === version);
  const waiting = pending || !(checked || known);
  const open = (entry: Pick<Artifact, "key">, replace = false) =>
    void navigate({ to: ARTIFACTS_PATH, search: { artifact: entry.key }, replace });
  const back = () => void navigate({ to: ARTIFACTS_PATH });
  const mainRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const { inboxShortcuts } = useForkSettings();
  const onSearchKey = useStableCallback((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      !matchesInboxShortcut(event, inboxShortcuts, "searchList", navigator.platform) ||
      !inboxKeyActs(event, "searchList", inboxShortcuts, { router, surface: mainRef.current })
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    focusInboxSearch();
    if (openKey !== undefined) back();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the list's search key on the window, ahead of the app's own find, as the Inbox does
  useEffect(() => {
    window.addEventListener("keydown", onSearchKey, { capture: true });
    return () => window.removeEventListener("keydown", onSearchKey, { capture: true });
  }, [onSearchKey]);
  // Each one opens in its own Space, as an ask does; a later switch away leaves it open.
  const shownDesk = shown === null ? null : artifactDesk(shown, board.data);
  const otherSpace = useSpaceOfDesk(board.data, shownDesk?.slug);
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
  const machine = failed.length === 1 ? machineOf(failed[0]!) : "";

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none [&_button:enabled]:cursor-pointer">
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={mainRef}
          data-inbox-main
          className="@container/inbox flex min-h-0 min-w-0 flex-1 flex-col bg-background"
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
              filtered={desk !== null}
              pending={pending}
              failed={failed.length > 0}
              refreshing={board.loading}
              onOpen={open}
              onRefresh={refresh}
              onConnect={board.source === null && !pending ? connectBoard : null}
              onClearFilter={() => setFilter(NO_INBOX_FILTER)}
              toolbar={
                <>
                  <ListFilterMenu {...filterProps} />
                  {/* The notice below says a read failed. */}
                  <BoardRefreshStatus
                    board={{ ...board, error: null, refresh }}
                    onConnect={connectBoard}
                    outlined
                  />
                </>
              }
              pills={<ListFilterPills {...filterProps} />}
              notice={
                failed.length === 0 ? null : (
                  <InboxReadFailed
                    message={
                      machine === ""
                        ? gt`Couldn't read some artifacts. The list may be out of date.`
                        : gt`Couldn't read the artifacts on ${{ machine }}. The list may be out of date.`
                    }
                    error={
                      board.error ??
                      gt`The machine didn't answer, or its list of artifacts can't be read.`
                    }
                    refreshing={board.loading}
                    onRetry={refresh}
                  />
                )
              }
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
              refreshing={board.loading}
              onRetry={refresh}
              panelRef={panelRef}
              onOpen={(entry) => open(entry, true)}
              onBack={back}
            />
          )}
        </div>
        {panelRef === null || shown === null ? null : (
          <InboxRightPanel hostRef={panelRef} replyTo={null} />
        )}
      </div>
    </SidebarInset>
  );
}

/** Where a row's artifact belongs: the shown Space, or with Spaces off its bot. */
function useSourceOf(): (artifact: Artifact) => {
  readonly name: string;
  readonly color: string | null;
} {
  const settings = useForkSettings();
  if (!settings.spacesEnabled) return (artifact) => ({ name: artifact.deskName, color: null });
  const { activeSpace } = resolveSpaces(settings);
  const source = { name: activeSpace.name, color: spaceTintColor(activeSpace.tint) };
  return () => source;
}

function ArtifactList(props: {
  readonly label: string;
  readonly artifacts: ReadonlyArray<Artifact>;
  readonly seen: ArtifactsSeen;
  readonly query: string | null;
  readonly filtered: boolean;
  /** A machine hasn't answered yet, so an empty list may still fill. */
  readonly pending: boolean;
  /** A machine's read failed, so an empty list may hide some. */
  readonly failed: boolean;
  readonly refreshing: boolean;
  readonly onOpen: (artifact: Artifact) => void;
  readonly onRefresh: () => void;
  readonly onConnect: (() => void) | null;
  readonly onClearFilter: () => void;
  readonly toolbar: ReactNode;
  readonly pills: ReactNode;
  readonly notice: ReactNode;
}) {
  const gt = useGT();
  const { artifacts, query, seen } = props;
  const spaceKey = useActiveSpaceViewKey();
  const sourceOf = useSourceOf();
  const ref = useRef<HTMLDivElement>(null);
  const [firstRow] = useState(() => inboxFirstRow("artifacts"));
  const leaveSearch = () => {
    // focusInboxList leaves focus in a text field.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    focusInboxList(ref.current);
  };
  const clearSearch = () => {
    setInboxSearch(inboxSearchKey(spaceKey, "artifacts"), null);
    leaveSearch();
  };
  const listProps = useInboxListProps({
    ref,
    tab: "artifacts",
    label: props.label,
    search: query,
    clearSearch,
  });
  const empty = artifacts.length === 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus onto the list as it opens, or as its rows first load, so its keys work without a click
  useEffect(() => {
    if (!empty) focusInboxList(ref.current);
  }, [empty]);
  return (
    <InboxListBody
      listProps={listProps}
      field={
        <InboxSearchField
          tab="artifacts"
          query={query ?? ""}
          results={artifacts.length}
          onLeave={leaveSearch}
        />
      }
      toolbar={props.toolbar}
      pills={props.pills}
      notice={props.notice}
    >
      {!empty ? (
        <InboxSearchQuery query={query ?? ""}>
          <InboxRows
            label={props.label}
            rows={artifacts.map((artifact, index) => (
              <ArtifactRow
                key={artifact.key}
                artifact={artifact}
                index={index - firstRow}
                news={artifactNews(artifact, seen)}
                source={sourceOf(artifact)}
                onOpen={props.onOpen}
              />
            ))}
          />
        </InboxSearchQuery>
      ) : props.pending ? (
        <PullRequestListGhost rows={5} caption={gt`Loading artifacts…`} />
      ) : (
        <InboxEmpty
          query={(query ?? "").trim()}
          searchHint={gt`Try fewer words, or the name of a bot.`}
          filtered={props.filtered}
          refreshing={props.refreshing}
          onConnect={props.onConnect}
          onRefresh={props.onRefresh}
          onClearFilter={props.onClearFilter}
          onClearSearch={clearSearch}
          otherwise={
            props.failed
              ? {
                  icon: TriangleAlertIcon,
                  title: gt`Some artifacts couldn't be read`,
                  detail: gt`Your bots may have made some that don't show here.`,
                  refresh: gt`Try again`,
                }
              : {
                  icon: LayersIcon,
                  title: gt`No artifacts`,
                  detail: gt`Pages, plans and images your bots make show up here, each with its versions.`,
                  refresh: gt`Check again`,
                }
          }
        />
      )}
    </InboxListBody>
  );
}

function ArtifactRow(props: {
  readonly artifact: Artifact;
  readonly index: number;
  readonly news: ReturnType<typeof artifactNews>;
  readonly source: { readonly name: string; readonly color: string | null };
  readonly onOpen: (artifact: Artifact) => void;
}) {
  const gt = useGT();
  const { artifact, news } = props;
  const latest = latestVersion(artifact);
  return (
    <InboxListRow
      entryKey={artifact.key}
      title={artifact.title}
      index={props.index}
      onOpen={() => props.onOpen(artifact)}
    >
      <InboxRowLines
        glyph={KIND_GLYPHS[artifact.kind]}
        mark={news === null ? null : <UnreadMark />}
        title={artifact.title}
        unread={news !== null}
        signals={
          news === null ? null : (
            <Badge size="sm" variant="info" data-artifact-news>
              {news === "new"
                ? gt({ context: "an artifact the user hasn't opened yet" })`New`
                : news === 1
                  ? gt`1 new version`
                  : gt`${{ count: news }} new versions`}
            </Badge>
          )
        }
        source={props.source.name}
        sourceColor={props.source.color}
        summary={latest.summary}
        status={
          <InboxRowStatus>
            {gt({ context: "an artifact's version number" })`v${{ version: latest.n }}`}
          </InboxRowStatus>
        }
        at={artifact.updatedAt}
      />
    </InboxListRow>
  );
}
