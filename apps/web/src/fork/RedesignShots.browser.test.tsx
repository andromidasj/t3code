// Screenshots of the whole app on the synthetic world, for judging a design by eye. Each fails on
// an uncaught error or a console error. Files land in apps/web/redesign-shots.
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

// Routes load lazily; their first transform would eat the test's timeout.
import "~/components/ChatView";
import "./InboxPage";
import type { FakeDriver } from "../../test/fakeEnvironment";
import { openWorld } from "../../test/world/fakeWorld";
import { SHOT_STATES } from "../../test/world/shotStates";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the Inbox suite's harness: a fake driver for the environment's socket
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

/** Collects uncaught errors, unhandled rejections and console errors until disposed. */
function watchErrors(): { readonly errors: ReadonlyArray<string> } & Disposable {
  const errors: string[] = [];
  const consoleError = vi.spyOn(console, "error").mockImplementation((...parts: unknown[]) => {
    errors.push(parts.map((part) => (part instanceof Error ? part.stack : String(part))).join(" "));
  });
  const uncaught = (event: ErrorEvent) => errors.push(`Uncaught: ${event.message}`);
  const rejected = (event: PromiseRejectionEvent) =>
    errors.push(`Unhandled rejection: ${String(event.reason)}`);
  window.addEventListener("error", uncaught);
  window.addEventListener("unhandledrejection", rejected);
  return {
    errors,
    [Symbol.dispose]: () => {
      consoleError.mockRestore();
      window.removeEventListener("error", uncaught);
      window.removeEventListener("unhandledrejection", rejected);
    },
  };
}

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1100, height: 800 },
];
const SHOTS = SHOT_STATES.flatMap((state) =>
  SIZES.flatMap((size) =>
    (["light", "dark"] as const).map((appearance) => ({
      ...size,
      state,
      appearance,
      file: `${state.name}-${size.width}x${size.height}-${appearance}`,
    })),
  ),
);

it.each(SHOTS)("shoots $file", async ({ state, file, ...look }) => {
  using watch = watchErrors();
  await using world = await openWorld(state.path, { ...state.options, ...look });
  void world;
  await state.ready();
  await document.fonts.ready;
  expect(document.documentElement.classList.contains("dark")).toBe(look.appearance === "dark");
  await page.screenshot({ path: `../../redesign-shots/${file}.png` });
  expect(watch.errors).toEqual([]);
});
