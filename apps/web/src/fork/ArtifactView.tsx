import { AuthFilesystemReadScope, AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { msg, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  HistoryIcon,
  LinkIcon,
  Maximize2Icon,
  MessageCircleQuestionMarkIcon,
  XIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { useOpenLink } from "~/browser/useOpenLink";
import { AssistantSelectionToolbar } from "~/components/chat/AssistantSelectionToolbar";
import { HtmlRenderDocument } from "~/components/files/BrowserDocumentFrame";
import { FileSurfaceLoading } from "~/components/files/fileSurfaceChrome";
import { PreviewImage } from "~/components/files/PreviewImage";
import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import {
  Menu,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "~/components/ui/menu";
import { Kbd } from "~/components/ui/kbd";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { useQuietThreadShells, useThreadShell } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { parseThreadLinkHref, threadLinkCandidates } from "@t3tools/shared/threadLinks";

import { addToThreadDraft, artifactCitationMessageId, showOpenedQuote } from "./artifactCitation";
import { formatArtifactLink, formatArtifactLinkHref, parseArtifactKey } from "./artifactLinks";
import {
  latestVersion,
  restoreRequestPlace,
  seenThrough,
  type Artifact,
  type ArtifactVersion,
} from "./artifacts.logic";
import { restoreVersion, useVersionContent } from "./artifactsData";
import { writeArtifactsSeen } from "./artifactsSeen";
import { ARTIFACTS_PATH } from "./artifactsView";
import { BoardItemCardsAllowed } from "./boardLinks";
import { FileOwnerContext } from "./fileOwner";
import {
  artifactAriaKey,
  artifactKeyLabel,
  useArtifactSequence,
  type ArtifactKey,
} from "./artifactKeys";
import { ArtifactReadFailed } from "./artifactList";
import { useOpenThread } from "./openThread";

const WholeFileMarkdown = lazy(() =>
  import("./WholeFileMarkdown").then((module) => ({
    default: module.WholeFileMarkdown,
  })),
);

// Its keys act from the page's column, and a link that opened it would keep focus.
const focusOnOpen = (view: HTMLElement | null) => view?.focus({ preventScroll: true });

/** "Dec 18, 11:07 AM", by this device's locale. */
function useVersionDate(): (at: string) => string {
  const format = new Intl.DateTimeFormat(useFormattingLocale(), {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (at) => format.format(Date.parse(at));
}

/** The artifact's own thread while this client can write to it, else null. */
function useArtifactThread(artifact: Artifact): ScopedThreadRef | null {
  const link = artifact.thread === null ? null : parseThreadLinkHref(artifact.thread.trim());
  const [written, decoded] =
    link === null ? [] : threadLinkCandidates(link, EnvironmentId.make(artifact.environmentId));
  const asWritten = useThreadShell(written ?? null);
  const asDecoded = useThreadShell(decoded ?? null);
  const shell = asWritten ?? asDecoded;
  return shell === null || shell.deletedAt || shell.archivedAt
    ? null
    : scopeThreadRef(shell.environmentId, shell.id);
}

/** An address or link whose artifact isn't listed: why, and the way on. */
export function ArtifactGone(props: {
  readonly artifactKey: string;
  readonly pending: boolean;
  readonly failed: ReadonlyArray<string>;
  readonly onRetry: () => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const ref = useRef<HTMLDivElement>(null);
  const connected: ReadonlyArray<string> = useConnectedEnvironmentIds();
  const environmentId = parseArtifactKey(props.artifactKey)?.environmentId ?? "";
  const canRead = useEnvironmentScope(EnvironmentId.make(environmentId), AuthFilesystemReadScope);
  useArtifactSequence({
    openKey: null,
    sequence: [],
    open: () => {},
    back: props.onBack,
    ref,
  });
  if (props.pending) return <PageNotice ref={ref} text={gt`Loading artifacts…`} />;
  const unread =
    !connected.includes(environmentId) || !canRead || props.failed.includes(environmentId);
  return (
    <PageNotice
      ref={ref}
      text={
        unread
          ? gt`Couldn't open this artifact. Its machine isn't connected, didn't answer, or doesn't let this device read its files.`
          : gt`This artifact is gone. It may have been removed or renamed.`
      }
    >
      {unread ? (
        <Button size="xs" variant="outline" onClick={props.onRetry}>
          {gt`Try again`}
        </Button>
      ) : null}
      <Button size="xs" variant="outline" onClick={props.onBack}>
        <ArrowLeftIcon />
        {gt`Back to Artifacts`}
      </Button>
    </PageNotice>
  );
}

/** The page's one line and its way on, while it has no artifact to show. */
function PageNotice(props: {
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly text: string;
  readonly children?: ReactNode;
}) {
  return (
    <div
      ref={props.ref}
      tabIndex={-1}
      className="chat-composer-lane min-h-0 flex-1 overflow-y-auto outline-none"
    >
      <div className="chat-content-lane flex flex-col items-start gap-2 py-4">
        <p className="text-muted-foreground text-sm">{props.text}</p>
        {props.children === undefined ? null : (
          <div className="flex flex-wrap items-center gap-1">{props.children}</div>
        )}
      </div>
    </div>
  );
}

/** A toolbar button named by `label`, with its key in its tooltip. */
function BarButton({
  label,
  shortcut,
  ...props
}: {
  readonly label: string;
  readonly shortcut: ArtifactKey;
} & Pick<ComponentProps<typeof Button>, "size" | "disabled" | "onClick" | "children">) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          {...props}
          variant="ghost-muted"
          aria-label={label}
          aria-keyshortcuts={artifactAriaKey(shortcut)}
        />
      }
      side="bottom"
      label={
        <span className="flex items-center gap-1.5">
          {label}
          <Kbd>{artifactKeyLabel(shortcut)}</Kbd>
        </span>
      }
    />
  );
}

/** Over an open artifact: back to its list, its place there with ↑ and ↓, then what it can do. */
function ArtifactBar(props: {
  readonly onBack: () => void;
  /** From 1; 0 for one the list doesn't hold. */
  readonly position: number;
  readonly count: number;
  readonly previous: Artifact | null;
  readonly next: Artifact | null;
  readonly onOpen: (artifact: Artifact) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { position, count, previous, next, onOpen } = props;
  return (
    <div className="shrink-0 border-border/60 border-b bg-background px-4 py-1">
      <div className="@container/detail-toolbar">
        {/* The first button's label, not its edge, lines up with the text below. */}
        <div className="-mx-2 flex min-h-7 min-w-0 items-center gap-1">
          <BarButton label={gt`Back to Artifacts`} shortcut="back" size="xs" onClick={props.onBack}>
            <ArrowLeftIcon />
            <span className="@max-md/detail-toolbar:sr-only">
              {gt({ context: "page of the pages, plans and images bots made" })`Artifacts`}
            </span>
          </BarButton>
          <span className="inline-flex shrink-0 items-center gap-0.5">
            {position === 0 ? null : (
              <span className="px-2 text-muted-foreground text-xs tabular-nums">
                {gt({ context: "an open artifact's place in its list" })`${{
                  position,
                }} of ${{ count }}`}
              </span>
            )}
            <BarButton
              label={gt`Previous artifact`}
              shortcut="previous"
              size="icon-xs"
              disabled={previous === null}
              onClick={() => previous !== null && onOpen(previous)}
            >
              <ArrowUpIcon />
            </BarButton>
            <BarButton
              label={gt`Next artifact`}
              shortcut="next"
              size="icon-xs"
              disabled={next === null}
              onClick={() => next !== null && onOpen(next)}
            >
              <ArrowDownIcon />
            </BarButton>
          </span>
          <div className="ms-auto flex min-w-0 items-center gap-0.5">{props.children}</div>
        </div>
      </div>
    </div>
  );
}

/** A toolbar action: its words where there's room, else its icon with a tooltip. */
function BarAction(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button size="xs" variant="ghost-muted" aria-label={props.label} onClick={props.onClick} />
      }
      side="bottom"
      label={props.label}
    >
      {props.icon}
      <span className="@max-3xl/detail-toolbar:hidden">{props.label}</span>
    </SharedTooltipTrigger>
  );
}

/**
 * One artifact open in its list's place: the version its address names, else the latest as it
 * opened, which a newer one never swaps out while it is read. Its versions are beside it, in a menu
 * where there's no room.
 */
export function ArtifactView(props: {
  readonly artifact: Artifact;
  /** The version its address names. */
  readonly version: number | null;
  /** The list's artifacts, which its steps follow. */
  readonly sequence: ReadonlyArray<Artifact>;
  /** The page's right panel, where a document's links open. */
  readonly panelRef: ScopedThreadRef | null;
  /** Its machine's last read failed, so a newer version may not be listed. */
  readonly failed: boolean;
  readonly refreshing: boolean;
  readonly onRetry: () => void;
  readonly onOpen: (artifact: Artifact) => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const openThread = useOpenThread();
  const { artifact, sequence } = props;
  const latest = latestVersion(artifact);
  // Null follows the latest, after a restore whose new version isn't listed yet.
  const [opened, setOpened] = useState<number | null>(latest.n);
  const n = props.version ?? opened ?? latest.n;
  const version = artifact.versions.find((entry) => entry.n === n) ?? null;
  const thread = useArtifactThread(artifact);
  const canWrite = useEnvironmentScope(
    EnvironmentId.make(artifact.environmentId),
    AuthFilesystemWriteScope,
  );
  const [fullScreen, setFullScreen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [failure, setFailure] = useState<{ readonly from: number; readonly why: string } | null>(
    null,
  );
  const ref = useRef<HTMLDivElement>(null);
  const { index, step } = useArtifactSequence({
    openKey: artifact.key,
    sequence,
    open: props.onOpen,
    back: props.onBack,
    ref,
  });
  const seenTo = opened ?? latest.n;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stores in this device's storage that the user has looked at the artifact, up to the latest it had
  useEffect(() => {
    writeArtifactsSeen((seen) => seenThrough(seen, artifact, seenTo));
  }, [artifact, seenTo]);
  const { copyToClipboard } = useCopyToClipboard<void>({
    target: {
      target: "artifact link",
      unavailableMessage: msg("Clipboard API is unavailable while copying link."),
      failureMessage: msg("Failed to copy link to the clipboard."),
    },
    onCopy: () => toastManager.add({ type: "success", title: gt`Link copied` }),
  });

  const show = (next: number) => {
    if (next === latest.n) setOpened(next);
    void navigate({
      to: ARTIFACTS_PATH,
      search: { artifact: artifact.key, ...(next === latest.n ? {} : { version: next }) },
      replace: true,
    });
  };
  const restore = async (from: number) => {
    if (restoring) return;
    setRestoring(true);
    setFailure(null);
    const outcome = await restoreVersion(artifact, from);
    setRestoring(false);
    if (outcome.state !== "restored") {
      const why =
        outcome.state === "unanswered"
          ? gt`The machine didn't answer. Try again in a minute.`
          : outcome.state === "unsent"
            ? gt`The machine didn't take the request. Check the connection, and that one of its projects holds ${{ folder: restoreRequestPlace(artifact, "").folder }}: it takes files nowhere else.`
            : outcome.summary || gt`The machine gave no reason.`;
      setFailure({ from, why });
      if (ref.current === null) {
        toastManager.add({
          type: "error",
          title: gt`Couldn't restore v${{ version: from }} of ${{ title: artifact.title }}`,
          description: why,
        });
      }
      return;
    }
    toastManager.add({
      type: "success",
      title: gt`v${{ version: from }} is back as the latest version of ${{ title: artifact.title }}`,
    });
    if (ref.current === null) return;
    setOpened(outcome.latest);
    void navigate({ to: ARTIFACTS_PATH, search: { artifact: artifact.key }, replace: true });
  };
  const addToThread = (text: string) => {
    if (thread === null) return;
    if (addToThreadDraft(thread, text)) {
      void openThread(thread);
      return;
    }
    toastManager.add({
      type: "error",
      title: gt`Unable to add to your message`,
      description: gt`The composer is busy; try again once it is ready.`,
    });
  };
  const link =
    version === null ? "" : formatArtifactLink({ ...artifact, version: n }, artifact.title);

  const content =
    version === null ? null : (
      <ArtifactContent
        key={version.path}
        artifact={artifact}
        version={version}
        thread={fullScreen ? null : thread}
        panelRef={props.panelRef}
        onCite={(quote) => addToThread(`${link} ${quote}`)}
        onEscape={() =>
          fullScreen
            ? setFullScreen(false)
            : ref.current?.querySelector<HTMLElement>("[data-artifact-content]")?.focus()
        }
      />
    );

  const pane = cn(
    "min-h-0 flex-1",
    artifact.kind === "md" ? "overflow-y-auto" : "flex flex-col overflow-hidden",
  );

  return (
    <div ref={ref} data-artifact-view className="flex min-h-0 flex-1 flex-col">
      <ArtifactBar
        onBack={props.onBack}
        position={index + 1}
        count={sequence.length}
        previous={step(-1)}
        next={step(1)}
        onOpen={props.onOpen}
      >
        {version === null ? null : (
          <>
            {thread === null ? null : (
              <BarAction
                icon={<MessageCircleQuestionMarkIcon />}
                label={gt`Ask about this version`}
                onClick={() => addToThread(link)}
              />
            )}
            <BarAction
              icon={<LinkIcon />}
              label={gt`Copy link`}
              onClick={() => copyToClipboard(formatArtifactLinkHref({ ...artifact, version: n }))}
            />
            <BarAction
              icon={<Maximize2Icon />}
              label={gt`Full screen`}
              onClick={() => setFullScreen(true)}
            />
          </>
        )}
        {thread === null ? null : (
          <BarAction
            icon={<ArrowUpRightIcon />}
            label={gt`Open thread`}
            onClick={() => void openThread(thread)}
          />
        )}
      </ArtifactBar>
      <div className="@container/artifact flex min-h-0 flex-1">
        <article aria-label={artifact.title} className="flex min-w-0 flex-1 flex-col">
          <header className="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-2.5">
            <div className="flex min-w-0 items-start gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="wrap-anywhere font-semibold text-base leading-snug tracking-tight">
                  {artifact.title}
                </h2>
                <p className="wrap-anywhere text-muted-foreground text-xs">
                  {version === null || version.summary === "" ? artifact.deskName : version.summary}
                </p>
              </div>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums leading-6 @max-3xl/artifact:hidden">
                {gt({ context: "an open version, and the number of the latest" })`v${{
                  version: n,
                }} of ${{ latest: latest.n }}`}
              </span>
              <div className="shrink-0 @3xl/artifact:hidden">
                <VersionsMenu artifact={artifact} shown={n} onShow={show} />
              </div>
            </div>
            {props.failed ? (
              <ArtifactReadFailed
                message={
                  version === null
                    ? gt`Couldn't read this artifact's versions, so v${{ version: n }} doesn't show here yet.`
                    : gt`Couldn't read this artifact's versions. A newer one may not show here yet.`
                }
                refreshing={props.refreshing}
                onRetry={props.onRetry}
              />
            ) : null}
            {version === null && props.failed ? null : version === null || n < latest.n ? (
              <OlderVersion
                n={n}
                latest={latest.n}
                gone={version === null}
                restoring={restoring}
                failure={failure?.from === n ? failure.why : null}
                onLatest={() => show(latest.n)}
                onRestore={canWrite && version !== null ? () => void restore(n) : null}
              />
            ) : artifact.unsaved ? (
              <p className="text-muted-foreground text-xs">
                {gt`Edited since this version. The edits show here once they are saved as a new one.`}
              </p>
            ) : null}
          </header>
          <div
            ref={focusOnOpen}
            tabIndex={-1}
            data-artifact-content
            className={cn("border-border/60 border-t outline-none", pane)}
          >
            {fullScreen ? null : content}
          </div>
        </article>
        <aside
          aria-label={gt`Versions`}
          className="hidden w-64 shrink-0 flex-col overflow-y-auto border-border/60 border-l px-2 py-3 @3xl/artifact:flex"
        >
          <h3 className="px-2 pb-1.5 font-medium text-muted-foreground text-xs">{gt`Versions`}</h3>
          <ArtifactVersions artifact={artifact} shown={n} onShow={show} />
        </aside>
      </div>
      <Dialog open={fullScreen} onOpenChange={setFullScreen}>
        <DialogPopup
          variant="media"
          showCloseButton={false}
          bottomStickOnMobile={false}
          mediaControlsPlacement="inside"
        >
          <DialogTitle className="sr-only">
            {gt({ context: "an artifact's title and version number" })`${{
              title: artifact.title,
            }} v${{ version: n }}`}
          </DialogTitle>
          <div className="flex h-[92vh] w-[92vw] flex-col overflow-hidden rounded-lg bg-background shadow-2xl ring-1 ring-border/70">
            <div className="flex shrink-0 items-center gap-2 border-border/60 border-b py-1.5 pr-1.5 pl-4">
              <span aria-hidden className="min-w-0 flex-1 truncate font-medium text-sm">
                {artifact.title}{" "}
                <span className="font-normal text-muted-foreground tabular-nums">
                  {gt({ context: "an artifact's version number" })`v${{ version: n }}`}
                </span>
              </span>
              <Button
                aria-label={gt`Close full screen`}
                size="icon-sm"
                variant="ghost"
                onClick={() => setFullScreen(false)}
              >
                <XIcon />
              </Button>
            </div>
            <div className={pane}>{content}</div>
          </div>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

/** Over any version but the latest: which it is, the way to the latest, and putting it back. */
function OlderVersion(props: {
  readonly n: number;
  readonly latest: number;
  /** The artifact has no such version. */
  readonly gone: boolean;
  readonly restoring: boolean;
  /** Why putting it back last failed, or null. */
  readonly failure: string | null;
  readonly onLatest: () => void;
  /** Null for a version that can't be put back from here. */
  readonly onRestore: (() => void) | null;
}) {
  const gt = useGT();
  return (
    <Alert variant={props.failure === null ? "info" : "error"} size="compact" data-artifact-older>
      <HistoryIcon />
      <AlertDescription>
        <span aria-live="polite" className="wrap-anywhere">
          {props.failure !== null
            ? gt`Couldn't restore v${{ version: props.n }}. ${{ why: props.failure }}`
            : props.gone
              ? gt`This artifact has no v${{ version: props.n }}. It may have been removed.`
              : gt`You're looking at v${{ version: props.n }}. The latest is v${{ latest: props.latest }}.`}
          {props.onRestore === null || props.failure !== null
            ? null
            : ` ${gt`Restoring adds this one again as the newest version, so nothing is lost.`}`}
        </span>
      </AlertDescription>
      <AlertAction>
        <Button size="xs" variant="outline" onClick={props.onLatest}>
          {gt`Show the latest`}
        </Button>
        {props.onRestore === null ? null : (
          // Not disabled as it waits, which would drop the keyboard's focus.
          <Button data-acts size="xs" aria-disabled={props.restoring} onClick={props.onRestore}>
            {props.restoring ? gt`Restoring…` : gt`Restore this version`}
          </Button>
        )}
      </AlertAction>
    </Alert>
  );
}

interface VersionsProps {
  readonly artifact: Artifact;
  readonly shown: number;
  readonly onShow: (n: number) => void;
}

/** Every version, newest first: its number, when, and what changed. */
function ArtifactVersions(props: VersionsProps) {
  const gt = useGT();
  const dateOf = useVersionDate();
  return (
    <ol className="flex flex-col gap-0.5">
      {props.artifact.versions.map((version) => {
        const shown = version.n === props.shown;
        return (
          <li key={version.n}>
            <button
              type="button"
              aria-current={shown || undefined}
              onClick={() => props.onShow(version.n)}
              className={cn(
                "flex w-full cursor-pointer flex-col rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
                shown ? "bg-accent" : "hover:bg-accent/60",
              )}
            >
              <span className="flex items-baseline gap-2 text-sm">
                <span className="font-medium tabular-nums">
                  {gt({ context: "an artifact's version number" })`v${{ version: version.n }}`}
                </span>
                <span className="truncate text-muted-foreground text-xs tabular-nums">
                  {dateOf(version.at)}
                </span>
              </span>
              {version.summary === "" ? null : (
                <span className="line-clamp-3 wrap-anywhere text-muted-foreground text-xs">
                  {version.summary}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** ArtifactVersions where there's no room beside the page. */
function VersionsMenu(props: VersionsProps) {
  const gt = useGT();
  const dateOf = useVersionDate();
  const latest = latestVersion(props.artifact).n;
  return (
    <Menu>
      <MenuTrigger
        aria-label={gt`Versions, v${{ version: props.shown }} of ${{ latest }} shown`}
        render={<Button size="xs" variant="outline" />}
      >
        <span className="tabular-nums">
          {gt({ context: "an open version, and the number of the latest" })`v${{
            version: props.shown,
          }} of ${{ latest }}`}
        </span>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup
        align="end"
        className="max-h-(--available-height) w-72 max-w-[90vw] overflow-y-auto"
      >
        <MenuRadioGroup
          value={String(props.shown)}
          onValueChange={(value: string) => props.onShow(Number(value))}
        >
          {props.artifact.versions.map((version) => (
            <MenuRadioItem key={version.n} value={String(version.n)} closeOnClick>
              <span className="flex min-w-0 flex-col">
                <span className="flex items-baseline">
                  <span className="font-medium tabular-nums">
                    {gt({ context: "an artifact's version number" })`v${{ version: version.n }}`}
                  </span>
                  <MenuItemDetail>{dateOf(version.at)}</MenuItemDetail>
                </span>
                {version.summary === "" ? null : (
                  <span className="line-clamp-2 wrap-anywhere text-muted-foreground text-xs">
                    {version.summary}
                  </span>
                )}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

interface ContentProps {
  readonly artifact: Artifact;
  readonly version: ArtifactVersion;
  /** Where a quote goes; null offers none. */
  readonly thread: ScopedThreadRef | null;
  readonly panelRef: ScopedThreadRef | null;
  /** A selection cited, as the composer's Markdown writes it. */
  readonly onCite: (quote: string) => void;
  /** Escape pressed inside an HTML page, which keeps the app's own keys out. */
  readonly onEscape: () => void;
}

/** A version's page, document or image, read as it opens. */
function ArtifactContent(props: ContentProps) {
  return props.artifact.kind === "image" ? (
    <ArtifactImage {...props} />
  ) : (
    <ArtifactText {...props} />
  );
}

function ArtifactImage({ artifact, version }: ContentProps) {
  const gt = useGT();
  const url = useAssetUrlState(EnvironmentId.make(artifact.environmentId), {
    _tag: "draft-workspace-file",
    cwd: artifact.root,
    path: version.path,
  });
  if (url._tag === "Failure") return <ContentNote text={gt`Couldn't load this image.`} />;
  return url._tag === "Success" ? (
    <PreviewImage src={url.url} name={artifact.title} isLocalFile />
  ) : (
    <FileSurfaceLoading />
  );
}

function ArtifactText(props: ContentProps) {
  const gt = useGT();
  const { artifact, version } = props;
  const { content, retry } = useVersionContent(artifact, version.path);
  if (content.state === "loading") return <FileSurfaceLoading />;
  if (content.state === "failed") {
    return (
      <ContentNote text={gt`Couldn't read this version from its machine.`}>
        <Button size="xs" variant="outline" onClick={retry}>
          {gt`Try again`}
        </Button>
      </ContentNote>
    );
  }
  return artifact.kind === "html" ? (
    <ArtifactHtml {...props} src={content.content} />
  ) : (
    <ArtifactMarkdown {...props} text={content.content} />
  );
}

function ContentNote(props: { readonly text: string; readonly children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 px-4 py-4">
      <p className="text-muted-foreground text-sm">{props.text}</p>
      {props.children}
    </div>
  );
}

/** The page in the app's own isolated frame (HtmlRenderDocument), which scrolls inside itself. */
function ArtifactHtml(props: ContentProps & { readonly src: string }) {
  const gt = useGT();
  const openLink = useOpenLink(null);
  const asking = useRef(false);
  // One at a time, so the page can't change the address under the reader's click.
  const askToOpen = (url: string) => {
    if (asking.current) return;
    asking.current = true;
    const id = toastManager.add({
      onRemove: () => {
        asking.current = false;
      },
      type: "info",
      title: gt`This page wants to open a link`,
      description: url,
      actionProps: {
        children: gt`Open link`,
        onClick: () => {
          toastManager.close(id);
          void openLink(url).catch((cause: unknown) => console.error(cause));
        },
      },
    });
  };
  return (
    <HtmlRenderDocument
      src={props.src}
      title={props.artifact.title}
      className="block min-h-0 w-full flex-1"
      onUnhandledEscape={props.onEscape}
      onLinkRequest={askToOpen}
    />
  );
}

function ArtifactMarkdown(props: ContentProps & { readonly text: string }) {
  const { artifact, version, thread, panelRef } = props;
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  // Media loads through any thread on the artifact's machine: its own, else the first listed.
  const there = useQuietThreadShells().find(
    (entry) => entry.environmentId === artifact.environmentId,
  );
  const mediaThreadRef = thread ?? (there && scopeThreadRef(there.environmentId, there.id));
  if (panelRef === null) return null;
  const source =
    thread === null
      ? {}
      : {
          "data-assistant-citation-source": artifactCitationMessageId({
            ...artifact,
            version: version.n,
          }),
          "data-assistant-citation-environment": thread.environmentId,
          "data-assistant-citation-thread": thread.threadId,
        };
  return (
    <div ref={setViewport} data-assistant-citation-viewport="true">
      {thread === null ? null : (
        <AssistantSelectionToolbar
          viewport={viewport}
          isWorking={false}
          threadRef={thread}
          onCite={(citation) => {
            props.onCite(serializeAssistantCitation(citation));
            return true;
          }}
        />
      )}
      <Suspense fallback={<FileSurfaceLoading />}>
        <div ref={(node) => (node === null ? undefined : showOpenedQuote(node))} {...source}>
          <BoardItemCardsAllowed value={false}>
            <FileOwnerContext
              value={{
                owner: { environmentId: artifact.environmentId, root: artifact.root },
                mediaThreadRef,
              }}
            >
              <WholeFileMarkdown
                cwd={artifact.root}
                relativePath={version.path}
                text={props.text}
                threadRef={panelRef}
              />
            </FileOwnerContext>
          </BoardItemCardsAllowed>
        </div>
      </Suspense>
    </div>
  );
}
