import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronRightIcon, FolderKanbanIcon } from "lucide-react";
import { Fragment, useId, type ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";

import { useAskMarkdown } from "./askMarkdown";
import { askProject } from "./askProject.logic";
import { AskQuestions } from "./AskQuestions";
import { AskReturnedFolds, AskReturnedText } from "./AskReturned";
import { AskFold, AskTurnLine } from "./AskTurns";
import { askBack } from "./askTurns.logic";
import { askDetails, splitAskQuestions } from "./askQuestions.logic";
import { boardItemDomain, plainBoardText, type BoardItemRow } from "./board.logic";
import { BoardNotReadyNote } from "./BoardItemDetailPanel";
import { AskBoardLinks } from "./BoardItemLink";
import { boardItemTypeLabel } from "./boardRows";
import { focusReason, foldAskBody, type FoldedContents } from "./focus.logic";
import { useFocusStore } from "./focusView";
import { useForkSettings } from "./forkSettings";
import { Age, inboxThreadTitle } from "./InboxSidebar";
import { inboxAriaKeyShortcut, inboxShortcutLabel } from "./inboxShortcuts.logic";
import { useOpenInboxProject, useProjectName } from "./InboxProjects";
import { useInboxMode } from "./inboxView";
import { scopedLinkRef, useInbox, useOpenThread } from "./useInbox";

/** Where a decision's card sits, the same over the tray as over its chat's composer. */
export const FOCUS_ARTICLE_CLASS = "chat-content-lane flex flex-col gap-6 pt-8 pb-8 outline-none";

/** The line over a decision: who asks, what kind of decision it is and how long it has waited. */
export function FocusMeta(props: { readonly parts: ReadonlyArray<ReactNode> }) {
  return (
    <div
      data-ask-chrome
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs"
    >
      {props.parts.map((part, index) =>
        part === null ? null : (
          // oxlint-disable-next-line react/no-array-index-key -- each part keeps its place in the line
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </div>
  );
}

// Past this a question reads better a step smaller, whole, than large and cut.
const LONG_QUESTION = 140;

/** The decision itself, the largest text on the page. */
export function FocusQuestion(props: { readonly id: string; readonly children: string }) {
  return (
    <h2
      id={props.id}
      className={cn(
        "text-pretty font-semibold tracking-tight wrap-anywhere",
        props.children.length > LONG_QUESTION ? "text-xl leading-snug" : "text-2xl leading-tight",
      )}
    >
      {props.children}
    </h2>
  );
}

/** The thread or desk that asks, a link where there is a thread to open. */
export function FocusSource(props: {
  readonly name: string;
  readonly color?: string | null;
  readonly onOpen: (() => void) | null;
}) {
  const label = (
    <span className="flex min-w-0 items-center gap-1.5">
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          props.color == null && "bg-muted-foreground/40",
        )}
        style={props.color == null ? undefined : { background: props.color }}
      />
      <span className="truncate">{props.name}</span>
    </span>
  );
  return props.onOpen === null ? (
    <span className="flex min-w-0 max-w-80">{label}</span>
  ) : (
    <button
      type="button"
      className="flex min-w-0 max-w-80 cursor-pointer items-center gap-0.5 rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onClick={props.onOpen}
    >
      {label}
      <ArrowUpRightIcon aria-hidden className="size-3 shrink-0" />
    </button>
  );
}

/** An ask as Focus shows it: its question, what its bot recommends, then the evidence folded. */
export function FocusCard(props: {
  readonly row: BoardItemRow;
  readonly titleId: string;
  /** The thread its chat shows, or undefined for the card alone, whose links open in `panelRef`. */
  readonly threadRef: ScopedThreadRef | undefined;
  readonly panelRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { row, threadRef } = props;
  const { item, desk } = row;
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const ownRef = scopedLinkRef(item.thread);
  const thread = useThreadShell(ownRef);
  const openThread = useOpenThread();
  const environmentId =
    threadRef?.environmentId ??
    (desk.environmentId == null ? null : EnvironmentId.make(desk.environmentId));
  const { askLinks, linkClicks, markdown } = useAskMarkdown({
    row,
    environmentId,
    threadRef,
    ...(threadRef === undefined ? { panelRef: props.panelRef } : {}),
  });
  const returned = askBack(item);
  const reason = focusReason(
    { kind: "item", key: row.key, row, sent: null, at: null, wakeAt: null },
    now,
  );
  const { details, questions } = splitAskQuestions(askDetails(item));
  const { lead, rest } = foldAskBody(item.summary, details);
  const folds = item.details === null ? [] : item.folds;
  const hasLead = lead.trim() !== "";
  return (
    <AskBoardLinks value={askLinks}>
      <div className="flex min-w-0 flex-col gap-4">
        <header className="flex min-w-0 flex-col gap-2.5">
          <FocusMeta
            parts={[
              <FocusSource
                key="source"
                name={thread === null ? desk.name : inboxThreadTitle(thread.title, gt)}
                color={boardItemDomain(desk, item)?.color ?? null}
                onOpen={ownRef === null || thread === null ? null : () => void openThread(ownRef)}
              />,
              <span key="type">{boardItemTypeLabel(item.type, gt)}</span>,
              item.checked === null || returned !== null ? null : (
                <span key="age" className="tabular-nums">
                  <Age at={item.checked} />
                </span>
              ),
              reason === "urgent" ? (
                <Badge key="reason" size="sm" variant="error">
                  {gt({ context: "badge on an ask that can't wait" })`Urgent`}
                </Badge>
              ) : reason === "due" ? (
                <Badge key="reason" size="sm" variant="warning">
                  {gt({ context: "badge on an ask whose date has come" })`Due`}
                </Badge>
              ) : null,
              <AskProjectPill key="project" row={row} />,
            ]}
          />
          <FocusQuestion id={props.titleId}>{plainBoardText(item.ask)}</FocusQuestion>
          <AskTurnLine item={item} desk={desk} />
        </header>
        {/* One gallery across the banner, summary, details and folds. */}
        <div className="contents" data-image-gallery {...linkClicks}>
          {item.banner === null ? null : (
            <BoardNotReadyNote>{markdown(item.banner, true)}</BoardNotReadyNote>
          )}
          {returned !== null ? (
            <>
              <AskReturnedText item={item} returned={returned} renderMarkdown={markdown} />
              <AskReturnedFolds
                item={item}
                desk={desk}
                returned={returned}
                renderMarkdown={markdown}
              />
            </>
          ) : (
            <>
              {item.summary === "" ? null : (
                <div className="text-base leading-relaxed">{markdown(item.summary, true)}</div>
              )}
              {hasLead ? <div className="text-sm">{markdown(lead)}</div> : null}
              {rest === null ? null : (
                <FocusEvidence rowKey={row.key} contents={rest.contents}>
                  {markdown(rest.text)}
                </FocusEvidence>
              )}
              <AskQuestions questions={questions} renderMarkdown={markdown} />
              {folds.map((fold) => (
                <AskFold key={fold.title} title={fold.title}>
                  {markdown(fold.text)}
                </AskFold>
              ))}
            </>
          )}
        </div>
      </div>
    </AskBoardLinks>
  );
}

/** The project an ask is about, where that is plain, and the way to it. */
function AskProjectPill(props: { readonly row: BoardItemRow }) {
  const gt = useGT();
  const project = askProject(useInbox(useInboxMode()).all.projects, props.row);
  const name = useProjectName(project);
  const openProject = useOpenInboxProject();
  if (project === null) return null;
  return (
    <button
      type="button"
      data-focus-project={project.key}
      aria-label={gt`Open the project ${{ name }}`}
      onClick={() => void openProject(project.key)}
      className="flex h-5 min-w-0 max-w-56 cursor-pointer items-center gap-1 rounded-full bg-foreground/5 px-2 outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <FolderKanbanIcon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{name}</span>
    </button>
  );
}

/** The rest of an ask's details, folded under a line that says what is in it. */
function FocusEvidence(props: {
  readonly rowKey: string;
  readonly contents: FoldedContents;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const bodyId = useId();
  const open = useFocusStore((state) => state.unfoldedKey === props.rowKey);
  const { inboxShortcuts } = useForkSettings();
  const keyLabel = inboxShortcutLabel(inboxShortcuts, "unfold", navigator.platform);
  const contents = useContentsLabel(props.contents);
  return (
    <section className="flex min-w-0 flex-col gap-3 border-border border-t pt-2">
      <Button
        data-focus-evidence
        size="sm"
        variant="ghost-muted"
        className="-mx-2 max-w-full self-start"
        aria-expanded={open}
        aria-controls={bodyId}
        aria-keyshortcuts={inboxAriaKeyShortcut(inboxShortcuts, "unfold", navigator.platform)}
        onClick={() => toggleEvidence(props.rowKey)}
      >
        <ChevronRightIcon aria-hidden className={cn(open && "rotate-90")} />
        <span>{gt({ context: "the part of an ask that backs it up" })`Evidence`}</span>
        {contents === "" ? null : <span className="min-w-0 truncate font-normal">{contents}</span>}
        {keyLabel === null ? null : <Kbd aria-hidden>{keyLabel}</Kbd>}
      </Button>
      <div id={bodyId} hidden={!open} className="min-w-0 text-sm">
        {open ? props.children : null}
      </div>
    </section>
  );
}

const toggleEvidence = (rowKey: string): void =>
  useFocusStore.setState((state) => ({
    unfoldedKey: state.unfoldedKey === rowKey ? null : rowKey,
  }));

/** "1 table, 3 paragraphs": what a fold holds, the things worth opening it for first. */
function useContentsLabel(contents: FoldedContents): string {
  const gt = useGT();
  const parts: string[] = [];
  const { tables, images, code, lists, paragraphs } = contents;
  if (tables > 0) parts.push(tables === 1 ? gt`1 table` : gt`${{ count: tables }} tables`);
  if (images > 0) parts.push(images === 1 ? gt`1 image` : gt`${{ count: images }} images`);
  if (code > 0) parts.push(gt({ context: "an ask's evidence holds a block of code" })`code`);
  if (lists > 0) parts.push(lists === 1 ? gt`1 list` : gt`${{ count: lists }} lists`);
  if (paragraphs > 0) {
    parts.push(paragraphs === 1 ? gt`1 paragraph` : gt`${{ count: paragraphs }} paragraphs`);
  }
  return parts.join(", ");
}

/** The ask's answers in full, for ones the tray has to cut. */
export function FocusAnswerList(props: { readonly labels: ReadonlyArray<string> }) {
  return (
    <section className="flex flex-col gap-1.5 border-border border-t pt-3">
      <h3 className="font-medium text-muted-foreground text-xs">
        <T context="heading over an ask's answers, in full">Answers</T>
      </h3>
      <ol className="flex list-decimal flex-col gap-1 ps-5 text-sm marker:text-muted-foreground">
        {props.labels.map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ol>
    </section>
  );
}
