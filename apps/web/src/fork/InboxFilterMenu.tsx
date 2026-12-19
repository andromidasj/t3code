import { useGT } from "gt-react";
import { FilterIcon, XIcon } from "lucide-react";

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

/**
 * The Inbox's one Filter button, with how many picks are on: a menu of the Space's bots (while it
 * has more than one), its Areas (domains) and Labels as checkboxes, each with what it would list
 * in the open place, and Clear filter. Picks are kept per Space (useInboxFilter).
 */
export function InboxFilterMenu(props: {
  readonly all: InboxModel;
  readonly tab: InboxTab;
  readonly filter: InboxFilter;
  readonly desks: ReadonlyArray<BoardDesk>;
  readonly onChange: (next: InboxFilter) => void;
}) {
  const gt = useGT();
  const { all, tab, filter, desks, onChange } = props;
  const deskLabel = useDeskLabel(desks);
  const facets = inboxFacets(all, tab, filter);
  const picks = pickCount(filter);
  const showDesks = desks.length > 1 || filter.desk !== null;
  if (!showDesks && facets.domains.length === 0 && facets.labels.length === 0) return null;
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
        render={<Button size="xs" variant={picks === 0 ? "ghost" : "secondary"} />}
      >
        <FilterIcon />
        {gt({ context: "button that opens the inbox's filter menu" })`Filter`}
        {picks === 0 ? null : (
          <span
            aria-hidden
            className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 font-semibold text-2xs text-background tabular-nums leading-none"
          >
            {picks}
          </span>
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
                  <MenuItemDetail>
                    {inboxTabCount(filterInbox(all, { ...filter, desk: null }), tab)}
                  </MenuItemDetail>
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

/** The filter's picks as small pills beside the place's title, each removing its pick. */
export function InboxFilterPills(props: {
  readonly all: InboxModel;
  readonly tab: InboxTab;
  readonly filter: InboxFilter;
  readonly desks: ReadonlyArray<BoardDesk>;
  readonly onChange: (next: InboxFilter) => void;
}) {
  const gt = useGT();
  const { filter, onChange } = props;
  const deskLabel = useDeskLabel(props.desks);
  if (pickCount(filter) === 0) return null;
  const facets = inboxFacets(props.all, props.tab, filter);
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
    <ul
      aria-label={gt`Filters on`}
      className="flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden"
    >
      {pills.map((pill) => (
        <li key={pill.key}>
          <button
            type="button"
            aria-label={gt`Remove filter ${{ filter: pill.label }}`}
            onClick={() => onChange({ ...filter, ...pill.remove })}
            className="group/pill inline-flex h-5 max-w-40 cursor-pointer items-center gap-1 rounded-full border border-border ps-2 pe-1 text-muted-foreground text-xs outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
          >
            {pill.color === null ? null : <DomainDot color={pill.color} />}
            <span className="truncate">{pill.label}</span>
            <XIcon
              aria-hidden
              className="size-3 shrink-0 opacity-60 group-hover/pill:opacity-100"
            />
          </button>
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
