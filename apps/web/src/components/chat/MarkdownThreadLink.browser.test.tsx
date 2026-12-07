import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import type { LocalApi } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { DEFAULT_FORK_SETTINGS, updateForkSettings } from "../../fork/forkSettings";
import { isMacPlatform } from "../../lib/utils";
import { linkedThreadSurface } from "../../linkedThreadSurface";
import { readLocalApi } from "../../localApi";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { MarkdownThreadLink } from "./MarkdownThreadLink";

const HERE = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("here"));
const panel = () => selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, HERE);

const state = vi.hoisted(() => ({
  reply: null as unknown,
  remote: null as unknown,
  cached: null as unknown,
  linked: new Map<string, string>(),
  connected: [] as Array<string>,
}));
vi.mock(import("../../state/threads"), async () => {
  const { Atom: EffectAtom } = await import("effect/reactivity");
  const byEnvironment = new Map<string, Atom.Atom<unknown>>();
  return {
    environmentThreadShells: {
      quietThreadShellAtom: (ref: { environmentId: string }) => {
        let atom = byEnvironment.get(ref.environmentId);
        if (atom === undefined) {
          atom = EffectAtom.make(() =>
            ref.environmentId === "remote"
              ? state.remote
              : ref.environmentId === "saved-vm"
                ? state.cached
                : null,
          );
          byEnvironment.set(ref.environmentId, atom);
        }
        return atom;
      },
    } as never,
  };
});
vi.mock(import("../../state/entities"), () => ({
  readThreadShell: ((ref: { environmentId: string } | null) =>
    ref?.environmentId === "remote"
      ? state.remote
      : ref?.environmentId === "saved-vm"
        ? state.cached
        : null) as never,
  // oxlint-disable-next-line typescript/no-useless-default-assignment -- mirrors the real useThreadRefs(enabled = true), which callers may call with no argument
  useThreadRefs: (enabled = true) =>
    enabled
      ? [{ environmentId: EnvironmentId.make("remote"), threadId: ThreadId.make("older-thread") }]
      : [],
  useProject: (ref: { projectId: string } | null) =>
    ref?.projectId === "essay-project" ? ({ title: "Essays" } as never) : null,
}));
vi.mock(import("../../state/environments"), () => ({
  // The click rule reads the client setting, whose module asks for these.
  useEnvironments: (() => []) as never,
  usePrimaryEnvironment: (() => null) as never,
  useEnvironmentIdentities: () => [
    { environmentId: EnvironmentId.make("environment"), label: "Here" },
    { environmentId: EnvironmentId.make("remote"), label: "Remote" },
    { environmentId: EnvironmentId.make("saved-vm"), label: "Saved VM" },
  ],
  useConnectedEnvironmentIds: () => state.connected as never,
}));
vi.mock(import("../../state/peerLinks"), () => ({
  useLinkedEnvironments: ((environmentId: string | null) =>
    environmentId === null ? new Map() : state.linked) as never,
}));
vi.mock(import("../ProjectFavicon"), () => ({
  ProjectFavicon: () => (
    <span role="img" aria-label="Essays project icon">
      P
    </span>
  ),
}));
vi.mock(import("../ThreadChipHoverCard"), () => ({ ThreadChipHoverCard: () => <span /> }));
vi.mock(import("../contextChipParts"), () => ({
  UnresolvedChip: ({ label }: { label: string }) => <span>{label}</span>,
}));
vi.mock(import("../../localApi"), { spy: true });
vi.mock(import("../../state/orchestration"), () => ({
  orchestrationEnvironment: { threadLinkMetadata: () => state.reply } as never,
}));

function setup() {
  const reply = Atom.make<
    AsyncResult.AsyncResult<Record<string, { title: string; projectId: ProjectId | null }>, string>
  >(AsyncResult.initial());
  state.reply = reply;
  state.linked = new Map();
  state.cached = null;
  state.connected = ["environment", "remote"];
  useRightPanelStore.setState({ byThreadKey: {} });
  state.remote = {
    environmentId: EnvironmentId.make("remote"),
    id: ThreadId.make("older-thread"),
    title: "Remote thread",
    projectId: ProjectId.make("essay-project"),
    lineage: {
      rootThreadId: ThreadId.make("older-thread"),
      parentThreadId: null,
      relationshipToParent: null,
    },
  };
  return { reply, registry: AtomRegistry.make() };
}

it.each([{ legacy: false, encoded: false }])(
  "resolves an unloaded thread with its icon and the correct destination, %j",
  async ({ legacy, encoded }) => {
    const { reply, registry } = setup();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    const environmentId = EnvironmentId.make("environment");
    const threadId = ThreadId.make(encoded ? "older%2Dthread" : "older-thread");
    await using screen = await render(
      <RegistryContext value={registry}>
        <MarkdownThreadLink
          environmentId={environmentId}
          link={{ environmentId: legacy ? null : environmentId, threadId }}
          label={null}
        />
      </RegistryContext>,
    );
    await expect
      .element(screen.getByRole("link", { name: "Thread, Thread", exact: true }))
      .toBeVisible();
    await act(() => registry.set(reply, AsyncResult.failure(Cause.fail("offline"))));
    await expect
      .element(screen.getByRole("link", { name: "Thread, Thread", exact: true }))
      .toBeVisible();
    await act(() =>
      registry.set(
        reply,
        AsyncResult.success({
          [threadId]: { title: "Older essay", projectId: ProjectId.make("essay-project") },
          ...(encoded
            ? {
                "older-thread": {
                  title: "Decoded essay",
                  projectId: ProjectId.make("essay-project"),
                },
              }
            : {}),
        }),
      ),
    );
    const link = screen.getByRole("link", { name: "Thread, Older essay" });
    await expect.element(link).toBeVisible();
    await expect.element(screen.getByRole("img", { name: "Essays project icon" })).toBeVisible();
    await link.click();
    await vi.waitFor(() =>
      expect(screen.router?.state.location.pathname).toBe(
        `/environment/${encodeURIComponent(threadId)}`,
      ),
    );
    if (encoded) {
      await act(() =>
        registry.set(
          reply,
          AsyncResult.success({
            "older-thread": { title: "Decoded essay", projectId: ProjectId.make("essay-project") },
          }),
        ),
      );
      const decoded = screen.getByRole("link", { name: "Thread, Decoded essay" });
      await expect.element(decoded).toBeVisible();
      await decoded.click();
      await vi.waitFor(() =>
        expect(screen.router?.state.location.pathname).toBe("/environment/older-thread"),
      );
    }
    await act(() => registry.set(reply, AsyncResult.success({})));
    if (legacy) {
      const remote = screen.getByRole("link", { name: "Thread, Remote thread" });
      await expect.element(remote).toBeVisible();
      await remote.click();
      await vi.waitFor(() =>
        expect(screen.router?.state.location.pathname).toBe("/remote/older-thread"),
      );
    } else {
      await expect
        .element(screen.getByText("Thread no longer available", { exact: true }))
        .toBeVisible();
    }
  },
);

it.for([{ name: "a machine only this environment links to", linkedId: "linked-vm" }])(
  "opens a thread on $name as a read through the link",
  async ({ linkedId }) => {
    const { registry } = setup();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    state.linked = new Map([[linkedId, "fs-17"]]);
    const environmentId = EnvironmentId.make("environment");
    const link = { environmentId: EnvironmentId.make(linkedId), threadId: ThreadId.make("there") };
    await using screen = await render(
      <RegistryContext value={registry}>
        <MarkdownThreadLink
          environmentId={environmentId}
          threadRef={HERE}
          link={link}
          label={null}
        />
      </RegistryContext>,
    );
    const chip = screen.getByRole("button", { name: "Thread, Thread on fs-17" });
    await chip.click();
    const surface = linkedThreadSurface({
      viaEnvironmentId: environmentId,
      ...link,
      label: "fs-17",
      title: null,
    });
    expect(panel()).toMatchObject({
      isOpen: true,
      activeSurfaceId: surface.id,
      surfaces: [surface],
    });
    await chip.click();
    expect(panel().surfaces).toHaveLength(1);
    expect(screen.router?.state.location.pathname).toBe("/");
    // The modifier reads it on the main screen instead, through the same environment.
    await chip.click({ modifiers: [isMacPlatform(navigator.platform) ? "Meta" : "Control"] });
    await vi.waitFor(() =>
      expect(screen.router?.state.location.pathname).toBe(`/linked/environment/${linkedId}/there`),
    );
    expect(panel().surfaces).toHaveLength(1);
  },
);

it.for([
  { openInSidePanelOnClick: true, plain: "panel", alternate: "main" },
  { openInSidePanelOnClick: false, plain: "main", alternate: "panel" },
] as const)(
  "opens a connected machine's thread link with openInSidePanelOnClick $openInSidePanelOnClick",
  async ({ openInSidePanelOnClick, plain, alternate }) => {
    const { registry } = setup();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    using _settings = {
      [Symbol.dispose]: () => updateForkSettings({ ...DEFAULT_FORK_SETTINGS }),
    };
    updateForkSettings({ openInSidePanelOnClick });
    const show = vi.fn(async (_items: unknown): Promise<string | null> => null);
    vi.mocked(readLocalApi).mockReturnValue({
      contextMenu: { show, close: vi.fn() },
    } as unknown as LocalApi);
    using _localApi = { [Symbol.dispose]: () => vi.mocked(readLocalApi).mockRestore() };
    const environmentId = EnvironmentId.make("environment");
    await using screen = await render(
      <RegistryContext value={registry}>
        <MarkdownThreadLink
          environmentId={environmentId}
          threadRef={HERE}
          link={{
            environmentId: EnvironmentId.make("remote"),
            threadId: ThreadId.make("older-thread"),
          }}
          label={null}
        />
      </RegistryContext>,
    );
    const chip = screen.getByRole("link", { name: "Thread, Remote thread" });
    await expect.element(chip).toBeVisible();
    const tab = "thread-env:remote:older-thread";
    const mainPath = "/remote/older-thread";
    const resetPanel = () => useRightPanelStore.setState({ byThreadKey: {} });
    /** Where the last gesture went, then puts the route and panel back. */
    const landed = async (): Promise<"panel" | "main"> => {
      await vi.waitFor(() =>
        expect(
          panel().surfaces.some((surface) => surface.id === tab) ||
            screen.router?.state.location.pathname === mainPath,
        ).toBe(true),
      );
      const place = screen.router?.state.location.pathname === mainPath ? "main" : "panel";
      if (place === "panel") expect(panel()).toMatchObject({ isOpen: true, activeSurfaceId: tab });
      else expect(panel().surfaces).toEqual([]);
      resetPanel();
      await act(() => screen.router?.navigate({ to: "/" }));
      return place;
    };

    await chip.click();
    expect(await landed()).toBe(plain);

    // ⌘/Ctrl-click and a middle click open the other place, never a browser tab as well.
    const modifier = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
    const element = chip.element();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, ...modifier });
    await act(() => element.dispatchEvent(click));
    expect(click.defaultPrevented).toBe(true);
    expect(await landed()).toBe(alternate);
    const middle = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
    await act(() => element.dispatchEvent(middle));
    expect(middle.defaultPrevented).toBe(true);
    expect(await landed()).toBe(alternate);

    // The context menu offers both places either way.
    for (const choice of ["panel", "main"] as const) {
      show.mockResolvedValueOnce(choice);
      await act(() =>
        element.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: 4,
            clientY: 4,
          }),
        ),
      );
      expect(await landed()).toBe(choice);
    }
    expect(show.mock.calls[0]![0]).toEqual([
      { id: "panel", label: "Open in side panel" },
      { id: "main", label: "Open in main view" },
    ]);
  },
);
