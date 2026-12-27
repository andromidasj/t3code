import "~/index.css";

import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { formatDayShort } from "@t3tools/shared/usageFormat";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { UsageChartView } from "./usagePagePreferences";
import { UsageProviderChart } from "./UsageProviderChart";

/** What the axis labels and their gap take from the chart's width. */
const AXIS = 56;

/** A chart of `count` days whose plot is `width` pixels wide, and what its hover card says. */
async function chart(
  view: UsageChartView,
  count: number,
  width: number,
  spent: Partial<Record<UsageProviderKind, Readonly<Record<number, number>>>>,
) {
  await page.viewport(900, 700);
  const providers = Object.keys(spent) as UsageProviderKind[];
  const days = Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10),
  );
  const daily = days.map((day, index) => {
    const costs = providers.map((provider) => [provider, spent[provider]?.[index] ?? 0] as const);
    return {
      day,
      costUsd: costs.reduce((sum, [, cost]) => sum + cost, 0),
      totalTokens: 0,
      byProvider: new Map(
        costs.map(([provider, costUsd]) => [provider, { costUsd, totalTokens: 0 }]),
      ),
    };
  });
  const container = document.createElement("div");
  container.style.width = `${width + AXIS}px`;
  container.style.height = "320px";
  document.body.append(container);
  const chartOf = (view: UsageChartView) => (
    <UsageProviderChart
      providers={providers}
      view={view}
      days={days}
      daily={daily}
      hours={[]}
      hourly={[]}
      metric="cost"
      referenceTime={undefined}
      resolution="day"
      timeZone="UTC"
      hour12
    />
  );
  const screen = await render(chartOf(view), { container });
  /** The card with the pointer at `x`, halfway up the given plot. */
  const cardAt = async (plot: "main" | "strip", x: number) => {
    const canvas = container.querySelectorAll("canvas")[plot === "main" ? 0 : 1]!;
    const box = canvas.parentElement!;
    expect(box.clientWidth).toBe(width);
    await userEvent.hover(box, { position: { x, y: box.clientHeight / 2 } });
    return container.querySelector("[class*='--usage-tooltip'], .bg-popover")!;
  };
  const switchTo = (view: UsageChartView) => screen.rerender(chartOf(view));
  return { cardAt, switchTo, days, [Symbol.asyncDispose]: () => screen[Symbol.asyncDispose]() };
}

it("names the day a crowded Share chart shows, and the strip's peak only over the strip", async () => {
  await using shown = await chart("share", 365, 400, {
    codex: { 4: 80, 5: 80 },
    claude: { 3: 125 },
  });
  const over = (await shown.cardAt("main", 5)).textContent;
  expect(over).toContain(formatDayShort(shown.days[4]!, "en"));
  expect(over).toContain("$80.00100%");
  // The strip draws one bar for both days, as tall as the higher one.
  const strip = (await shown.cardAt("strip", 5)).textContent;
  expect(strip).toContain(formatDayShort(shown.days[3]!, "en"));
  expect(strip).toContain("$125.00100%");

  // The strip goes away under the pointer, which leaves nothing to leave.
  await shown.switchTo("daily");
  await shown.cardAt("main", 100);
  await shown.switchTo("share");
  const again = (await shown.cardAt("main", 5)).textContent;
  expect(again).toContain(formatDayShort(shown.days[4]!, "en"));
});

it("names the day of the bar under the pointer when the plot is an odd number of pixels wide", async () => {
  await using shown = await chart("daily", 90, 401, { codex: { 23: 125 } });
  const card = (await shown.cardAt("main", 107)).textContent;
  expect(card).toContain(formatDayShort(shown.days[23]!, "en"));
  expect(card).toContain("$125.00");
});

it("points at no provider that spent nothing on the day a Share band blends into", async () => {
  await using shown = await chart("share", 90, 401, {
    codex: { 24: 80, 25: 80 },
    claude: { 23: 5 },
  });
  const dimmed = (card: Element) =>
    [...card.querySelectorAll(".opacity-50")].map((row) => row.textContent);
  const between = await shown.cardAt("main", 107);
  expect(between.textContent).toContain(formatDayShort(shown.days[23]!, "en"));
  expect(dimmed(between)).toEqual([]);
  expect(dimmed(await shown.cardAt("main", 113))).toEqual(["Claude Code$0.000%"]);
});
