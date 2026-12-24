import {
  BriefcaseIcon,
  EyeIcon,
  FolderIcon,
  GlobeIcon,
  HouseIcon,
  LayersIcon,
  StarIcon,
  TerminalIcon,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";

import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";

import type { SidebarSpace, SpaceIconId, SpaceTintId } from "./spaces.logic";

const SPACE_ICONS: Readonly<Record<SpaceIconId, LucideIcon>> = {
  home: HouseIcon,
  eye: EyeIcon,
  briefcase: BriefcaseIcon,
  star: StarIcon,
  terminal: TerminalIcon,
  layers: LayersIcon,
  folder: FolderIcon,
  globe: GlobeIcon,
};

// Mid-tone hues that read on light and dark sidebars; every use mixes them down to a wash.
const TINT_COLORS: Readonly<Record<Exclude<SpaceTintId, "none">, string>> = {
  indigo: "#7c6cf0",
  sky: "#3b8fd9",
  emerald: "#12a383",
  amber: "#d9952b",
  rose: "#df5f7f",
};

/** The tint's color; "none" is the text color, so its pills stay neutral. */
export function spaceTintColor(tint: SpaceTintId): string {
  return tint === "none" ? "var(--foreground)" : TINT_COLORS[tint];
}

/**
 * A surface washed in the tint: `fill`% background, an `edge`% inset outline, and text
 * `text`% of the way to the tint. Inline, since the theme has no token per Space.
 */
export function tintedStyle(
  tint: SpaceTintId,
  input: { readonly fill: number; readonly edge: number; readonly text: number },
): CSSProperties {
  const color = spaceTintColor(tint);
  return {
    backgroundColor: `color-mix(in oklab, ${color} ${input.fill}%, transparent)`,
    boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${color} ${input.edge}%, transparent)`,
    color: `color-mix(in oklab, ${color} ${input.text}%, var(--foreground))`,
  };
}

export function SpaceGlyph(props: { readonly icon: SpaceIconId; readonly className?: string }) {
  const Icon = SPACE_ICONS[props.icon];
  return <Icon aria-hidden className={props.className} />;
}

/** The Space's icon in its tinted rounded square, as the header and the editor show it. */
export function SpaceBadge(props: {
  readonly icon: SpaceIconId;
  readonly tint: SpaceTintId;
  /** `row` is a sidebar row's icon size. */
  readonly size?: "default" | "row";
  readonly className?: string;
}) {
  const row = props.size === "row";
  return (
    <span
      aria-hidden
      data-space-badge
      style={tintedStyle(props.tint, { fill: 19, edge: 30, text: 66 })}
      className={cn(
        "flex shrink-0 items-center justify-center transition-colors duration-300",
        row ? "size-4.5 rounded-sm" : "size-6.5 rounded-lg",
        props.className,
      )}
    >
      <SpaceGlyph icon={props.icon} className={row ? "size-3" : "size-3.75"} />
    </span>
  );
}

/** A Space's icon and name as a small tag, for a row that belongs to another Space. */
export function SpaceTag(props: {
  readonly space: Pick<SidebarSpace, "icon" | "name" | "tint">;
  readonly "data-testid"?: string;
}) {
  const { space } = props;
  return (
    <Badge
      size="sm"
      variant="label"
      data-testid={props["data-testid"]}
      style={{ "--label": spaceTintColor(space.tint) } as CSSProperties}
      className="max-w-24"
    >
      <SpaceGlyph icon={space.icon} className="size-2.5" />
      <span className="truncate">{space.name}</span>
    </Badge>
  );
}
