import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
} from "~/providerInstances";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { UsageLimitsPooled } from "./UsageLimitsPooled";
import { DEFAULT_LIMITS_VIEW } from "./usagePagePreferences";

const now = Date.parse("2026-01-01T00:00:00.000Z");

function claude(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${instanceId}@example.com` },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent,
          resetsAt,
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    },
  };
}

it.each([
  ["default account resets first", "2026-01-03T00:00:00.000Z", "2026-01-07T00:00:00.000Z"],
  ["second account resets first", "2026-01-07T00:00:00.000Z", "2026-01-03T00:00:00.000Z"],
])("popover badges match the model picker when the %s", async (_, defaultReset, secondReset) => {
  const providers = [
    claude("claudeAgent", 88, defaultReset),
    claude("claudeAgent_2", 0, secondReset),
  ];
  const entries = deriveProviderInstanceEntries(providers);
  const [defaultBadge, secondBadge] = entries.map((entry) =>
    resolveProviderInstanceInitials(entry, entries),
  );
  expect(defaultBadge).not.toBe(secondBadge);

  // Wide enough for the popover to open beside an account's row rather than over the next one.
  await page.viewport(1280, 800);
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );

  const popoverBadge = async (segment: RegExp, left: string) => {
    await screen.getByRole("button", { name: segment }).first().hover();
    // The outgoing segment's panel stays mounted while the shared popover moves.
    const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");
    await expect.poll(() => panel()?.textContent).toContain(left);
    return panel()?.querySelector("[aria-hidden]:not(svg)")?.textContent;
  };
  expect({
    default: await popoverBadge(/12% left/, "12%"),
    second: await popoverBadge(/100% left/, "100%"),
  }).toEqual({ default: defaultBadge, second: secondBadge });
});

it.each([1, 6, 24] as const)(
  "Simple and Detailed name every account and give a limit the same run-out time, burning for %ih",
  async (burnHours) => {
    const reset = "2026-01-04T00:00:00.000Z";
    const providers = [claude("ada", 80, reset), claude("babbage", 70, reset)];
    const presentations = new Map([
      [
        EnvironmentId.make("primary"),
        { entry: { target: { label: "Local" } }, serverConfig: { providers } },
      ],
    ]);
    // Drained faster and faster, so each choice of hours runs out at a time of its own.
    const samples = [48, 24, 12, 6, 3, 1, 0.5].map((hoursAgo) => ({
      at: now - hoursAgo * 3_600_000,
      remaining: 25 + hoursAgo ** 0.9,
      resetsAt: Date.parse(reset),
    }));
    const runsOut = async (simple: boolean) => {
      await using screen = await render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <UsageLimitsPooled
            now={now}
            presentations={presentations}
            historyOf={() => samples}
            view={{ ...DEFAULT_LIMITS_VIEW, burnHours }}
            simple={simple}
          />
        </RegistryContext.Provider>,
      );
      for (const name of ["ada@example.com", "babbage@example.com"]) {
        await expect.element(screen.getByText(name)).toBeVisible();
      }
      const text = screen.getByRole("region").element().textContent;
      return /(?:runs out |\(estimate\))(\w+ \d+:\d+ [AP]M)/.exec(text)?.[1];
    };
    const simple = await runsOut(true);
    expect(simple).toBeDefined();
    expect(simple).toBe(await runsOut(false));
  },
);

it("names the only account of a provider, and hides its address in Broadcast mode", async () => {
  const providers = [
    {
      ...claude("ada", 40, "2026-01-04T00:00:00.000Z"),
      auth: { status: "authenticated" as const, email: "oliver.o'neill@büro.example" },
    },
  ];
  const presentations = new Map([
    [
      EnvironmentId.make("primary"),
      { entry: { target: { label: "Local" } }, serverConfig: { providers } },
    ],
  ]);
  try {
    for (const broadcastMode of [false, true]) {
      __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, broadcastMode });
      for (const simple of [true, false]) {
        await using screen = await render(
          <RegistryContext.Provider value={appAtomRegistry}>
            <UsageLimitsPooled now={now} presentations={presentations} simple={simple} />
          </RegistryContext.Provider>,
        );
        const name = broadcastMode ? "Account OB" : "oliver.o'neill@büro.example";
        await expect.element(screen.getByText(name)).toBeVisible();
        expect(screen.container.innerHTML.includes("neill")).toBe(!broadcastMode);
      }
    }
  } finally {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  }
});

it.each(["Claude", "oliver.o'neill@büro.example"])(
  "writes no address in an account's details in Broadcast mode (named %s)",
  async (displayName) => {
    const provider = {
      ...claude("ada", 40, "2026-01-04T00:00:00.000Z"),
      displayName,
      auth: { status: "authenticated" as const, email: "oliver.o'neill@büro.example" },
    };
    const presentations = new Map([
      [
        EnvironmentId.make("primary"),
        { entry: { target: { label: "Local" } }, serverConfig: { providers: [provider] } },
      ],
    ]);
    try {
      __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, broadcastMode: true });
      await using screen = await render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <UsageLimitsPooled now={now} presentations={presentations} simple />
        </RegistryContext.Provider>,
      );
      await screen.getByRole("button", { name: /60% left/ }).hover();
      const panel = page.getByRole("dialog");
      await expect.element(panel.getByText("Even pace")).toBeVisible();
      for (const button of panel.getByRole("button").elements()) {
        (button as HTMLElement).click();
      }
      await expect.element(panel.getByText("Even pace")).toBeVisible();
      expect(document.body.innerHTML).not.toContain("neill");
      expect(panel.element().textContent).toContain("Account OB");
    } finally {
      __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    }
  },
);
