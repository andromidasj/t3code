import appCss from "../index.css?inline";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import type { SidebarProviderEntry } from "~/components/sidebar/SidebarThreadRow";
import { SidebarProvider } from "~/components/ui/sidebar";
import { makeThreadFixture } from "~/test-fixtures";

import { render } from "../../test/render";
import { SpacePinnedGrid } from "./SpacePinnedGrid";
import type { SidebarSpace } from "./spaces.logic";
import type { SpaceGridTile } from "./spacesView.logic";
import type { ForkSidebarSpaces, SpacesGroup, SpacesThread } from "./useSidebarSpaces";

const env = EnvironmentId.make("local");
const codex = ProviderInstanceId.make("codex");

function tile(id: string, status: "working" | "idle"): SpaceGridTile<SpacesThread, SpacesGroup> {
  const thread = makeThreadFixture({
    environmentId: env,
    id: ThreadId.make(id),
    projectId: ProjectId.make("desk"),
    title: id,
    providerInstanceId: codex,
    ...(status === "working"
      ? {
          latestRun: {
            runId: RunId.make(`${id}-run`),
            status: "running" as const,
            requestedAt: null,
            startedAt: null,
            completedAt: null,
            assistantMessageId: null,
          },
        }
      : {}),
  });
  return {
    key: `${env}:${id}`,
    thread,
    group: null,
    label: id,
    defaultLabel: id,
    status,
    unread: false,
    selected: false,
  };
}

function gridSpaces(tiles: SpaceGridTile<SpacesThread, SpacesGroup>[]): ForkSidebarSpaces {
  const space: SidebarSpace = {
    id: "home",
    name: "Home",
    icon: "home",
    tint: "indigo",
    projectKeys: [],
    gridThreadKeys: tiles.map((entry) => entry.key),
    gridLabels: {},
  };
  return {
    view: { shownSpace: space, tiles },
    state: { spaces: [space], defaultSpaceId: "home", activeSpaceId: "home" },
    save: () => undefined,
  } as unknown as ForkSidebarSpaces;
}

const entry: SidebarProviderEntry = {
  instanceId: codex,
  driverKind: ProviderDriverKind.make("codex"),
  enabled: true,
  displayName: "Codex",
  models: [],
};

/** Splits `circle at X Y, ...` at its top-level spaces, so `calc(a * b)` stays one token. */
function cutoutCenter(mask: string): [string, string] {
  const start = mask.indexOf("circle at ") + "circle at ".length;
  const tokens: string[] = [];
  let depth = 0;
  let token = "";
  for (const char of mask.slice(start)) {
    if (depth === 0 && (char === " " || char === ",")) {
      if (token !== "") tokens.push(token);
      token = "";
      if (char === "," || tokens.length === 2) break;
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    token += char;
  }
  return [tokens[0]!, tokens[1]!];
}

/** A CSS length as the browser lays it out inside `parent`. */
function resolveLength(parent: HTMLElement, length: string): number {
  const probe = document.createElement("span");
  probe.style.cssText = `position:absolute;left:0;top:0;height:0;width:${length}`;
  parent.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}

function expectCutoutOnBadge(masked: HTMLElement, badge: HTMLElement) {
  const computed = getComputedStyle(masked);
  const mask =
    computed.getPropertyValue("mask-image") || computed.getPropertyValue("-webkit-mask-image");
  const [x, y] = cutoutCenter(mask.slice(mask.lastIndexOf("radial-gradient(circle at")));
  const box = masked.getBoundingClientRect();
  const badgeBox = badge.getBoundingClientRect();
  const parent = masked.parentElement!;
  expect(
    Math.abs(box.left + resolveLength(parent, x) - (badgeBox.left + badgeBox.width / 2)),
  ).toBeLessThan(0.5);
  expect(
    Math.abs(box.top + resolveLength(parent, y) - (badgeBox.top + badgeBox.height / 2)),
  ).toBeLessThan(0.5);
}

describe("SpacePinnedGrid provider badge", () => {
  it.each(["13px", "16px", "18px"])(
    "aligns the provider badge and keeps tiles as tall at a %s root font size",
    async (fontSize) => {
      using stack = new DisposableStack();
      const style = document.createElement("style");
      style.textContent = appCss;
      document.head.append(style);
      stack.defer(() => style.remove());
      const previousFontSize = document.documentElement.style.fontSize;
      document.documentElement.style.fontSize = fontSize;
      stack.defer(() => {
        document.documentElement.style.fontSize = previousFontSize;
      });
      await using _screen = await render(
        <SidebarProvider>
          <div style={{ width: 268 }}>
            <SpacePinnedGrid
              spaces={gridSpaces([
                tile("working", "working"),
                { ...tile("long", "idle"), label: "Reader survey: shorten the onboarding copy" },
              ])}
              providerEntriesByEnvironment={new Map([[env, new Map([[codex, entry]])]])}
              environmentLabelById={new Map()}
              showEnvironments={false}
              jumpLabelByKey={null}
              onOpenThread={() => undefined}
              onNewThread={() => undefined}
            />
          </div>
        </SidebarProvider>,
      );
      const working = document.querySelector<HTMLElement>(
        `[data-testid="space-grid-tile-${env}:working"]`,
      )!;
      const badge = working.querySelector<HTMLElement>('[data-testid="space-grid-provider"]')!;
      const avatar = badge.previousElementSibling as HTMLElement;
      expectCutoutOnBadge(avatar, badge);
      const ring = working.querySelector<HTMLElement>('[data-testid="space-grid-ring-working"]')!;
      expectCutoutOnBadge(ring, badge);

      // A two-line name shows whole lines and leaves its tile as tall as a one-line one's.
      const long = document.querySelector<HTMLElement>(
        `[data-testid="space-grid-tile-${env}:long"]`,
      )!;
      const lines = (tileElement: HTMLElement) =>
        tileElement.querySelector(".line-clamp-2")!.getBoundingClientRect().height;
      expect(lines(long)).toBeCloseTo(lines(working) * 2, 0);
      expect(long.getBoundingClientRect().height).toBe(working.getBoundingClientRect().height);
    },
  );
});
