import { useGT } from "gt-react";
import {
  FileTextIcon,
  ImageIcon,
  LayersIcon,
  ListFilterIcon,
  PanelsTopLeftIcon,
  SearchIcon,
  TriangleAlertIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

import { PullRequestListGhost } from "~/components/pullRequest/PullRequestGhosts";
import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { cn } from "~/lib/utils";
import { useEnvironments } from "~/state/environments";

import { Age } from "./Age";
import {
  ARTIFACT_SEARCH_INPUT,
  artifactAriaKey,
  focusArtifactList,
  focusSearchWhenAsked,
  returnToArtifactList,
  setArtifactSearch,
  useArtifactListProps,
} from "./artifactKeys";
import {
  artifactNews,
  latestVersion,
  type Artifact,
  type ArtifactBot,
  type ArtifactKind,
  type ArtifactsSeen,
} from "./artifacts.logic";
import { useForkSettings } from "./forkSettings";
import { IconAction } from "./panelTabs";
import { spaceTintColor } from "./spaceLook";
import { resolveSpaces } from "./spaces.logic";

const KIND_GLYPHS: Readonly<Record<ArtifactKind, LucideIcon>> = {
  html: PanelsTopLeftIcon,
  md: FileTextIcon,
  image: ImageIcon,
};

/** Text with the list's search marked wherever it appears, any case. */
function Highlight(props: { readonly text: string; readonly query: string }): ReactNode {
  const { text } = props;
  const needle = props.query.trim().toLowerCase();
  if (needle === "") return text;
  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
    if (at > from) parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} data-artifact-search-match className="rounded-xs bg-warning/32 text-inherit">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  return parts.length === 0 ? text : [...parts, text.slice(from)];
}

/**
 * The list's search: filters as you type and says how many match; ↓ goes to the first result and
 * Enter opens it, Escape clears it, then goes back to the list.
 */
function SearchField(props: {
  readonly query: string;
  readonly results: number;
  readonly onLeave: () => void;
}) {
  const gt = useGT();
  const firstRow = (input: HTMLElement) =>
    input.closest("[data-artifact-list]")?.querySelector<HTMLElement>("[data-artifact-row]") ??
    null;
  return (
    <InputGroup className="min-w-0 flex-1 **:[input]:h-9 sm:**:[input]:h-8">
      <InputGroupAddon>
        <SearchIcon aria-hidden />
      </InputGroupAddon>
      {/* Native search inputs clear on Escape even during IME composition. */}
      <InputGroupInput
        ref={focusSearchWhenAsked}
        data-artifact-search-input
        type="text"
        role="searchbox"
        value={props.query}
        aria-label={gt`Search the list`}
        aria-keyshortcuts={artifactAriaKey("search")}
        placeholder={gt`Search artifacts`}
        onChange={(event) => setArtifactSearch(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const bare = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
          if (event.key === "Escape") {
            if (props.query === "") props.onLeave();
            else setArtifactSearch("");
          } else if (event.key === "ArrowDown" && bare) firstRow(event.currentTarget)?.focus();
          else if (event.key === "Enter") firstRow(event.currentTarget)?.click();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      {props.query === "" ? null : (
        <InputGroupAddon align="inline-end">
          {props.query.trim() === "" ? null : (
            <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
              {props.results === 1 ? gt`1 result` : gt`${{ count: props.results }} results`}
            </span>
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Clear search`}
            onClick={(event) => {
              setArtifactSearch("");
              event.currentTarget
                .closest('[data-slot="input-group"]')
                ?.querySelector<HTMLElement>(ARTIFACT_SEARCH_INPUT)
                ?.focus();
            }}
          >
            <XIcon />
          </Button>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

/** The list's filter: the Space's bots, each with how many of the found ones it made. */
export interface ArtifactFilter {
  readonly bots: ReadonlyArray<ArtifactBot & { readonly count: number }>;
  readonly everyBot: number;
  /** The picked bot's key. */
  readonly bot: string | null;
  readonly onPick: (bot: string | null) => void;
}

/** A bot's name, with its machine once the bots span more than one. */
function useBotLabel(bots: ReadonlyArray<ArtifactBot>) {
  const { environments } = useEnvironments();
  const several = new Set(bots.map((bot) => bot.environmentId)).size > 1;
  return (bot: ArtifactBot) => {
    const machine = several
      ? environments.find((entry) => entry.environmentId === bot.environmentId)?.label
      : undefined;
    return machine === undefined ? bot.name : `${bot.name} · ${machine}`;
  };
}

function FilterMenu({ bots, bot, everyBot, onPick }: ArtifactFilter) {
  const gt = useGT();
  const labelOf = useBotLabel(bots);
  return (
    <Menu>
      <MenuTrigger
        aria-label={bot === null ? gt`Filter` : gt`Filter, ${{ count: 1 }} on`}
        render={<Button variant="outline" disabled={bot === null && bots.length < 2} />}
      >
        <ListFilterIcon className="size-4" />
        {gt({ context: "button that opens a list's filter menu" })`Filter`}
        {bot === null ? null : (
          <Badge aria-hidden size="sm" variant="secondary">
            1
          </Badge>
        )}
      </MenuTrigger>
      <MenuPopup
        align="start"
        className="max-h-[min(28rem,var(--available-height))] min-w-56 overflow-y-auto [&_[role^=menuitem]]:cursor-pointer"
      >
        <MenuGroup>
          <MenuGroupLabel>{gt({ context: "filter section of bots" })`Bot`}</MenuGroupLabel>
          <MenuRadioGroup
            value={bot ?? ""}
            onValueChange={(value: string) => onPick(value === "" ? null : value)}
          >
            <MenuRadioItem value="" closeOnClick={false}>
              <span className="flex items-center">
                {gt`All bots`}
                <MenuItemDetail>{everyBot}</MenuItemDetail>
              </span>
            </MenuRadioItem>
            {bots.map((entry) => (
              <MenuRadioItem key={entry.key} value={entry.key} closeOnClick={false}>
                <span className="flex items-center">
                  <span className="min-w-0 truncate">{labelOf(entry)}</span>
                  <MenuItemDetail>{entry.count}</MenuItemDetail>
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem disabled={bot === null} onClick={() => onPick(null)}>
          <XIcon />
          {gt`Clear filter`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** The picked bot under the toolbar, which a click removes. */
function FilterPill({ bots, bot, onPick }: ArtifactFilter) {
  const gt = useGT();
  const labelOf = useBotLabel(bots);
  const picked = bots.find((entry) => entry.key === bot);
  if (picked === undefined) return null;
  const label = labelOf(picked);
  return (
    <div className="flex min-w-0">
      <Badge
        size="control"
        variant="outline"
        render={
          <button
            data-acts
            type="button"
            aria-label={gt`Remove filter ${{ filter: label }}`}
            onClick={() => onPick(null)}
          />
        }
      >
        <span className="max-w-32 truncate">{label}</span>
        <XIcon aria-hidden />
      </Badge>
    </div>
  );
}

/** Where a read failed: what may be missing, why, and a way to try again. */
export function ArtifactReadFailed(props: {
  readonly message: string;
  readonly refreshing: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <Alert variant="warning" size="compact" data-artifact-read-failed>
      <TriangleAlertIcon />
      <AlertDescription>
        <Tooltip>
          <TooltipTrigger render={<span />}>{props.message}</TooltipTrigger>
          <TooltipPopup side="bottom" className="max-w-80 whitespace-pre-wrap">
            {gt`The machine didn't answer, or its list of artifacts can't be read.`}
          </TooltipPopup>
        </Tooltip>
      </AlertDescription>
      <AlertAction>
        <Button size="xs" variant="outline" onClick={props.onRetry}>
          <RefreshIcon refreshing={props.refreshing} />
          {gt`Retry`}
        </Button>
      </AlertAction>
    </Alert>
  );
}

/** What an empty list means, and the one thing to do about it. */
function NothingListed(props: {
  readonly searching: boolean;
  readonly filtered: boolean;
  /** A machine's read failed, so there may be some. */
  readonly failed: boolean;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onClearFilter: () => void;
  readonly onClearSearch: () => void;
}) {
  const gt = useGT();
  // Not disabled as it reads, which would drop the keyboard's focus.
  const refresh = (label: string) => (
    <Button size="sm" variant="outline" onClick={props.onRefresh}>
      <RefreshIcon size="sm" refreshing={props.refreshing} />
      {label}
    </Button>
  );
  const shown = props.searching
    ? {
        icon: SearchIcon,
        title: gt`Nothing matches your search`,
        detail: gt`Try fewer words, or the name of a bot.`,
        action: (
          <Button size="sm" variant="outline" onClick={props.onClearSearch}>
            <XIcon />
            {gt`Clear search`}
          </Button>
        ),
      }
    : props.filtered
      ? {
          icon: ListFilterIcon,
          title: gt`Nothing here matches this filter`,
          detail: gt`Clear it to see the whole list.`,
          action: (
            <Button size="sm" variant="outline" onClick={props.onClearFilter}>
              <XIcon />
              {gt`Clear filter`}
            </Button>
          ),
        }
      : props.failed
        ? {
            icon: TriangleAlertIcon,
            title: gt`Some artifacts couldn't be read`,
            detail: gt`Your bots may have made some that don't show here.`,
            action: refresh(gt`Try again`),
          }
        : {
            icon: LayersIcon,
            title: gt`No artifacts`,
            detail: gt`Pages, plans and images your bots make show up here, each with its versions.`,
            action: refresh(gt`Check again`),
          };
  return (
    <Empty size="compact">
      <EmptyMedia variant="icon">
        <shown.icon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{shown.title}</EmptyTitle>
        <EmptyDescription>{shown.detail}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>{shown.action}</EmptyContent>
    </Empty>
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

/** The Space's artifacts under their search, filter and refresh, in the pull request list's style. */
export function ArtifactList(props: {
  readonly label: string;
  readonly artifacts: ReadonlyArray<Artifact>;
  readonly seen: ArtifactsSeen;
  readonly query: string;
  readonly filter: ArtifactFilter;
  /** A machine hasn't answered yet, so an empty list may still fill. */
  readonly pending: boolean;
  /** What a failed read left out; null while none failed. */
  readonly failure: string | null;
  readonly refreshing: boolean;
  readonly onOpen: (artifact: Artifact) => void;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const { artifacts, query, seen, filter, failure, refreshing, onRefresh } = props;
  const sourceOf = useSourceOf();
  const ref = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== "";
  const leaveSearch = () => {
    // focusArtifactList leaves focus in a text field.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    focusArtifactList(ref.current);
  };
  const clearSearch = () => {
    setArtifactSearch("");
    leaveSearch();
  };
  const listProps = useArtifactListProps({ ref, searching: query !== "", clearSearch });
  const empty = artifacts.length === 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- puts the list where it was left as it opens, or as its rows first load, so its keys work without a click
  useEffect(() => {
    if (!empty) returnToArtifactList(ref.current);
  }, [empty]);
  return (
    <div
      {...listProps}
      data-artifact-list
      role="region"
      aria-label={props.label}
      // The scroll padding keeps a row the keys reach clear of the fade.
      className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 scroll-pt-(--workspace-titlebar-scroll-fade-height) scroll-pb-2 overflow-y-auto"
    >
      <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-w-0 basis-full @lg/artifacts:flex-1 @lg/artifacts:basis-0">
              <SearchField query={query} results={artifacts.length} onLeave={leaveSearch} />
            </div>
            <FilterMenu {...filter} />
            <IconAction label={gt`Refresh artifacts`} outlined onClick={onRefresh}>
              <RefreshIcon refreshing={refreshing} />
            </IconAction>
          </div>
          <FilterPill {...filter} />
          {failure === null ? null : (
            <ArtifactReadFailed message={failure} refreshing={refreshing} onRetry={onRefresh} />
          )}
        </div>
        {!empty ? (
          <div role="list" aria-label={props.label} className="flex w-full flex-col gap-0.5">
            {artifacts.map((artifact) => (
              <ArtifactRow
                key={artifact.key}
                artifact={artifact}
                query={query}
                news={artifactNews(artifact, seen)}
                source={sourceOf(artifact)}
                onOpen={props.onOpen}
              />
            ))}
          </div>
        ) : props.pending ? (
          <PullRequestListGhost rows={5} caption={gt`Loading artifacts…`} />
        ) : (
          <NothingListed
            searching={searching}
            filtered={filter.bot !== null}
            failed={failure !== null}
            refreshing={refreshing}
            onRefresh={onRefresh}
            onClearFilter={() => filter.onPick(null)}
            onClearSearch={clearSearch}
          />
        )}
      </WorkspacePageContainer>
    </div>
  );
}

/** Its title and age, then where it comes from, its last change and its version. */
function ArtifactRow(props: {
  readonly artifact: Artifact;
  readonly query: string;
  readonly news: ReturnType<typeof artifactNews>;
  readonly source: { readonly name: string; readonly color: string | null };
  readonly onOpen: (artifact: Artifact) => void;
}) {
  const gt = useGT();
  const { artifact, news, query, source } = props;
  const latest = latestVersion(artifact);
  const Glyph = KIND_GLYPHS[artifact.kind];
  const badge =
    news === null ? null : (
      <Badge size="sm" variant="info" data-artifact-news>
        {news === "new"
          ? gt({ context: "an artifact the user hasn't opened yet" })`New`
          : news === 1
            ? gt`1 new version`
            : gt`${{ count: news }} new versions`}
      </Badge>
    );
  return (
    // Rows off screen skip their layout and paint, at about a row's height until first drawn.
    <div
      role="listitem"
      className="relative flex min-h-14 items-center rounded-md hover:bg-accent/60 [contain-intrinsic-size:auto_3.5rem] [content-visibility:auto]"
    >
      {/* Its ::after covers the whole row, so the row is one target with one focus ring. */}
      <button
        type="button"
        data-artifact-row={artifact.key}
        onClick={() => props.onOpen(artifact)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch px-3 py-2.5 text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset"
      >
        {news === null ? null : (
          <span
            data-artifact-unread
            role="img"
            aria-label={gt`Unread`}
            className="absolute top-[1.0625rem] left-[3px] size-1.5 rounded-full bg-primary"
          />
        )}
        <span className="mt-0.5 flex w-4 shrink-0 justify-center self-start">
          <Glyph aria-hidden className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-start gap-2">
            <span
              data-artifact-title
              className={cn(
                "min-w-0 flex-1 truncate text-sm @max-md/artifacts:line-clamp-2 @max-md/artifacts:whitespace-normal @max-md/artifacts:wrap-anywhere",
                news !== null && "font-semibold",
              )}
            >
              <Highlight text={artifact.title} query={query} />
            </span>
            <span className="flex h-5 min-w-5 shrink-0 items-center justify-end gap-1.5 text-2xs text-muted-foreground">
              <span className="contents @max-md/artifacts:hidden">{badge}</span>
              <span className="whitespace-nowrap tabular-nums">
                <Age at={artifact.updatedAt} />
              </span>
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-x-1.5 overflow-hidden text-2xs text-muted-foreground">
            {/* A narrow list leaves the first line to the title. */}
            <span className="hidden @max-md/artifacts:contents">{badge}</span>
            <span className="flex min-w-0 max-w-48 shrink-0 items-center gap-1.5 @max-md/artifacts:max-w-2/5">
              <span
                aria-hidden
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  source.color === null && "bg-muted-foreground/40",
                )}
                style={source.color === null ? undefined : { background: source.color }}
              />
              <span className="truncate">
                <Highlight text={source.name} query={query} />
              </span>
            </span>
            {latest.summary === "" ? null : (
              <span className="min-w-0 flex-1 truncate">
                <Highlight text={latest.summary} query={query} />
              </span>
            )}
            <span className="ml-auto shrink-0 pl-2">
              {gt({ context: "an artifact's version number" })`v${{ version: latest.n }}`}
            </span>
          </span>
        </span>
      </button>
    </div>
  );
}
