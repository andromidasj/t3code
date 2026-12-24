import { useGT } from "gt-react";
import { ListFilterIcon, XIcon } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuCheckboxItem,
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
import { useEnvironments } from "~/state/environments";

import type { BoardDesk } from "./boardData";
import { deskFilterLabel } from "./boardDiscovery";
import {
  filterInbox,
  inboxFacets,
  inboxTabCount,
  NO_INBOX_FILTER,
  type InboxFacets,
  type InboxFilter,
  type InboxModel,
  type InboxTab,
} from "./inbox.logic";

/** How many picks the filter holds: its desk, domains and labels. */
const pickCount = (filter: InboxFilter) =>
  filter.domains.length + filter.labels.length + (filter.desk === null ? 0 : 1);

/** Each desk's name as the picker shows it, told apart by machine when two share a name. */
function useDeskLabel(desks: ReadonlyArray<BoardDesk>) {
  const { environments } = useEnvironments();
  const machines = new Map(
    environments.map((environment) => [environment.environmentId as string, environment.label]),
  );
  return (desk: BoardDesk) => deskFilterLabel(desk, desks, machines);
}

/** What a list's filter offers: its bots, Areas and Labels, each with what it would list. */
export interface InboxFilterFacets extends InboxFacets {
  /** What every bot would list. */
  readonly everyDesk: number;
}

const tabFacets = (all: InboxModel, tab: InboxTab, filter: InboxFilter): InboxFilterFacets => ({
  ...inboxFacets(all, tab, filter),
  everyDesk: inboxTabCount(filterInbox(all, { ...filter, desk: null }), tab),
});

interface InboxFilterProps {
  readonly all: InboxModel;
  readonly tab: InboxTab;
  readonly filter: InboxFilter;
  readonly desks: ReadonlyArray<BoardDesk>;
  readonly onChange: (next: InboxFilter) => void;
}

interface ListFilterProps extends Omit<InboxFilterProps, "all" | "tab"> {
  readonly facets: InboxFilterFacets;
}

/** The Filter button of the Inbox's tab. */
export function InboxFilterMenu({ all, tab, ...props }: InboxFilterProps) {
  return <ListFilterMenu {...props} facets={tabFacets(all, tab, props.filter)} />;
}

/** The picks of the Inbox's tab. */
export function InboxFilterPills({ all, tab, ...props }: InboxFilterProps) {
  return <ListFilterPills {...props} facets={tabFacets(all, tab, props.filter)} />;
}

/**
 * A list's one Filter button, with how many picks are on: a menu of the Space's bots (while it
 * has more than one), its Areas (domains) and Labels as checkboxes, each with what it would list
 * in the open place, and Clear filter. It stays in place with nothing to pick, as while the Board
 * loads. Picks are kept per Space (useInboxFilter).
 */
export function ListFilterMenu(props: ListFilterProps) {
  const gt = useGT();
  const { facets, filter, desks, onChange } = props;
  const deskLabel = useDeskLabel(desks);
  const picks = pickCount(filter);
  const showDesks = desks.length > 1 || filter.desk !== null;
  const nothingToPick =
    picks === 0 && !showDesks && facets.domains.length === 0 && facets.labels.length === 0;
  const toggle = (key: "domains" | "labels", value: string, checked: boolean) =>
    onChange({
      ...filter,
      [key]: checked
        ? [...filter[key], value]
        : filter[key].filter((entry: string) => entry !== value),
    });
  return (
    <Menu>
      <MenuTrigger
        aria-label={picks === 0 ? gt`Filter` : gt`Filter, ${{ count: picks }} on`}
        render={<Button variant="outline" disabled={nothingToPick} />}
      >
        <ListFilterIcon className="size-4" />
        {gt({ context: "button that opens the inbox's filter menu" })`Filter`}
        {picks === 0 ? null : (
          <Badge aria-hidden size="sm" variant="secondary">
            {picks}
          </Badge>
        )}
      </MenuTrigger>
      <MenuPopup
        align="start"
        className="max-h-[min(28rem,var(--available-height))] min-w-56 overflow-y-auto [&_[role^=menuitem]]:cursor-pointer"
      >
        {showDesks ? (
          <MenuGroup>
            <MenuGroupLabel>{gt({
              context: "inbox filter section of bot desks",
            })`Bot`}</MenuGroupLabel>
            <MenuRadioGroup
              value={filter.desk ?? ""}
              onValueChange={(value: string) =>
                onChange({ ...filter, desk: value === "" ? null : value })
              }
            >
              <MenuRadioItem value="" closeOnClick={false}>
                <span className="flex items-center">
                  {gt`All bots`}
                  <MenuItemDetail>{facets.everyDesk}</MenuItemDetail>
                </span>
              </MenuRadioItem>
              {desks.map((desk) => (
                <MenuRadioItem key={desk.slug} value={desk.slug} closeOnClick={false}>
                  <span className="flex items-center">
                    <span className="min-w-0 truncate">{deskLabel(desk)}</span>
                    <MenuItemDetail>
                      {facets.desks.find((entry) => entry.desk.slug === desk.slug)?.count ?? 0}
                    </MenuItemDetail>
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        ) : null}
        {facets.domains.length === 0 ? null : (
          <MenuGroup>
            {showDesks ? <MenuSeparator /> : null}
            <MenuGroupLabel>
              {gt({ context: "inbox filter section of domains, such as Ops or Money" })`Area`}
            </MenuGroupLabel>
            {facets.domains.map(({ domain, count }) => (
              <MenuCheckboxItem
                key={domain.slug}
                closeOnClick={false}
                checked={filter.domains.includes(domain.slug)}
                onCheckedChange={(checked) => toggle("domains", domain.slug, checked)}
              >
                <span className="flex items-center gap-2">
                  <DomainDot color={domain.color} />
                  <span className="min-w-0 truncate">{domain.label}</span>
                  <MenuItemDetail>{count}</MenuItemDetail>
                </span>
              </MenuCheckboxItem>
            ))}
          </MenuGroup>
        )}
        {facets.labels.length === 0 ? null : (
          <MenuGroup>
            {showDesks || facets.domains.length > 0 ? <MenuSeparator /> : null}
            <MenuGroupLabel>{gt({
              context: "inbox filter section of labels",
            })`Labels`}</MenuGroupLabel>
            {facets.labels.map(({ label, count }) => (
              <MenuCheckboxItem
                key={label}
                closeOnClick={false}
                checked={filter.labels.includes(label)}
                onCheckedChange={(checked) => toggle("labels", label, checked)}
              >
                <span className="flex items-center">
                  <span className="min-w-0 truncate">#{label}</span>
                  <MenuItemDetail>{count}</MenuItemDetail>
                </span>
              </MenuCheckboxItem>
            ))}
          </MenuGroup>
        )}
        <MenuSeparator />
        <MenuItem disabled={picks === 0} onClick={() => onChange(NO_INBOX_FILTER)}>
          <XIcon />
          {gt`Clear filter`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** The filter's picks as small pills under the toolbar, each removing its pick. */
export function ListFilterPills(props: ListFilterProps) {
  const gt = useGT();
  const { facets, filter, onChange } = props;
  const deskLabel = useDeskLabel(props.desks);
  if (pickCount(filter) === 0) return null;
  const desk = props.desks.find((entry) => entry.slug === filter.desk);
  const pills = [
    ...(desk === undefined
      ? []
      : [
          { key: `desk:${desk.slug}`, label: deskLabel(desk), color: null, remove: { desk: null } },
        ]),
    ...filter.domains.map((slug) => {
      const domain = facets.domains.find((entry) => entry.domain.slug === slug)?.domain;
      return {
        key: `domain:${slug}`,
        label: domain?.label ?? slug,
        color: domain?.color ?? null,
        remove: { domains: filter.domains.filter((entry) => entry !== slug) },
      };
    }),
    ...filter.labels.map((label) => ({
      key: `label:${label}`,
      label: `#${label}`,
      color: null,
      remove: { labels: filter.labels.filter((entry) => entry !== label) },
    })),
  ];
  return (
    <ul aria-label={gt`Filters on`} className="flex min-w-0 flex-wrap items-center gap-1">
      {pills.map((pill) => (
        <li key={pill.key}>
          <Badge
            size="control"
            variant="outline"
            render={
              <button
                type="button"
                aria-label={gt`Remove filter ${{ filter: pill.label }}`}
                onClick={() => onChange({ ...filter, ...pill.remove })}
              />
            }
          >
            {pill.color === null ? null : <DomainDot color={pill.color} />}
            <span className="max-w-32 truncate">{pill.label}</span>
            <XIcon aria-hidden />
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function DomainDot(props: { readonly color: string | null }) {
  return (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-full bg-muted-foreground/40"
      style={props.color === null ? undefined : { background: props.color }}
    />
  );
}
