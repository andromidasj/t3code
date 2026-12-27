import { formatPercent } from "@t3tools/shared/usageFormat";
import { useLocale, useMessages, type Msg } from "gt-react";
import type { ReactNode } from "react";
import { UsageMeter } from "../chat/UsageMeter";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export interface ShareSegment {
  readonly label: string | Msg;
  readonly value: number;
  readonly color: string;
}

interface ShareProps {
  readonly label: string;
  readonly segments: readonly ShareSegment[];
  readonly format: (value: number) => string;
}

/** The bar over its legend, which carries every figure; the bar's tooltips are pointer-only. */
export function UsageShares({ label, segments, format }: ShareProps) {
  const m = useMessages();
  const locale = useLocale();
  const visible = segments.filter((segment) => segment.value > 0);
  const total = visible.reduce((sum, segment) => sum + segment.value, 0);
  return (
    <>
      <div aria-hidden className="flex h-2.5 gap-0.5">
        {visible.map((segment) => (
          <SharedTooltipTrigger
            key={m(segment.label)}
            render={
              <div
                className="relative h-full min-w-1 rounded-xs"
                // Grow by percent share: flex-grow values summing under 1 leave part of the track empty.
                style={{
                  flex: `${(segment.value / total) * 100} 1 0`,
                  color: segment.color,
                }}
              >
                <UsageMeter fill={100} wide={segment.value / total > 0.4} />
              </div>
            }
            label={
              <>
                {m(segment.label)}, {format(segment.value)},{" "}
                {formatPercent(segment.value / total, undefined, locale)}
              </>
            }
          />
        ))}
      </div>
      <ul aria-label={label} className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {visible.map((segment) => (
          <li key={m(segment.label)} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="size-2 rounded-xs"
              style={{ backgroundColor: segment.color }}
            />
            <span className="text-muted-foreground">{m(segment.label)}</span>{" "}
            <span className="text-foreground tabular-nums">{format(segment.value)}</span>
            <span className="sr-only">
              , {formatPercent(segment.value / total, undefined, locale)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

export function UsageShareBar({
  label,
  segments,
  format,
  aside,
}: ShareProps & { readonly aside?: ReactNode }) {
  if (!segments.some((segment) => segment.value > 0)) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-medium text-foreground">{label}</h3>
        {aside}
      </div>
      <UsageShares label={label} segments={segments} format={format} />
    </div>
  );
}
