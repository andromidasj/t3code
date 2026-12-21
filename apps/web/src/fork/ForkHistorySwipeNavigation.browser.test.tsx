import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render, stubGlobal } from "../../test/render";
import { ForkHistorySwipeNavigation } from "./ForkHistorySwipeNavigation";
import { updateForkSettings } from "./forkSettings";
import { useSpaceSwipe } from "./useSpaceSwipe";

/** An entry to swipe back to, and a spy on going there, which would unload the test page. */
function historyWithBack() {
  window.history.pushState(null, "", window.location.href);
  return vi.spyOn(window.history, "back").mockImplementation(() => {});
}

function swipe(target: Element, deltas: ReadonlyArray<number>) {
  for (const deltaX of deltas) {
    target.dispatchEvent(new WheelEvent("wheel", { deltaX, bubbles: true, composed: true }));
  }
}

const swipeBack = (target: Element) => swipe(target, [-130, 0]);

it.each([
  [true, 0],
  [false, 1],
] as const)(
  "with disableHistorySwipeNavigation %s, a swipe back navigates %i times",
  async (disabled, navigations) => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    using navigateHistory = historyWithBack();
    updateForkSettings({ disableHistorySwipeNavigation: disabled });
    await using screen = await render(<ForkHistorySwipeNavigation />);
    const panel = screen.container.appendChild(document.createElement("div"));
    panel.style.cssText = "width: 200px; height: 20px";

    swipeBack(panel);

    expect(navigateHistory).toHaveBeenCalledTimes(navigations);
  },
);

/** A sidebar whose sideways swipe switches Spaces, as SpaceFrame wires it. */
function SpaceSwipeArea(props: {
  readonly onSwitch: (direction: -1 | 1) => void;
  readonly canGo?: (direction: -1 | 1) => boolean;
}) {
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  useSpaceSwipe(frame, {
    enabled: true,
    canGo: props.canGo ?? (() => true),
    onSwitch: props.onSwitch,
  });
  return <div ref={setFrame} data-testid="space-swipe" style={{ width: 200, height: 20 }} />;
}

it("goes neither back nor forward for a swipe that switched the Space", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  using navigateHistory = historyWithBack();
  updateForkSettings({ disableHistorySwipeNavigation: false });
  const onSwitch = vi.fn();
  await using screen = await render(
    <>
      <ForkHistorySwipeNavigation />
      <SpaceSwipeArea onSwitch={onSwitch} />
    </>,
  );
  const area = screen.container.querySelector('[data-testid="space-swipe"]')!;

  swipe(area, [-40, -40, -40, 0]);

  expect(onSwitch.mock.calls).toEqual([[-1]]);
  expect(navigateHistory).not.toHaveBeenCalled();
});

it("goes neither back nor forward for the tail of a desktop swipe that switched on its first wheel", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  using navigateHistory = historyWithBack();
  const begins: Array<() => void> = [];
  const ends: Array<() => void> = [];
  const listen = (listeners: Array<() => void>) => (listener: () => void) => {
    listeners.push(listener);
    return () => void listeners.splice(listeners.indexOf(listener), 1);
  };
  using _bridge = stubGlobal("desktopBridge", {
    onTrackpadScrollBegin: listen(begins),
    onTrackpadScrollEnd: listen(ends),
  });
  updateForkSettings({ disableHistorySwipeNavigation: false });
  const onSwitch = vi.fn();
  await using screen = await render(
    <>
      <ForkHistorySwipeNavigation />
      <SpaceSwipeArea onSwitch={onSwitch} />
    </>,
  );
  const area = screen.container.querySelector('[data-testid="space-swipe"]')!;

  // The gesture's first wheel reaches the page before Electron's scroll begin.
  swipe(area, [-42]);
  for (const begin of begins) begin();
  swipe(area, [-45, -45, -45]);
  for (const end of ends) end();

  expect(onSwitch.mock.calls).toEqual([[-1]]);
  expect(navigateHistory).not.toHaveBeenCalled();
});

it.each([false, true])(
  "goes neither back nor forward for a swipe that bounced past the first Space (reduced motion %s)",
  async (reduced) => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    using navigateHistory = historyWithBack();
    const matchMedia = window.matchMedia.bind(window);
    using _motion = vi
      .spyOn(window, "matchMedia")
      .mockImplementation((query) =>
        query.includes("reduced-motion")
          ? ({ matches: reduced } as MediaQueryList)
          : matchMedia(query),
      );
    updateForkSettings({ disableHistorySwipeNavigation: false });
    const onSwitch = vi.fn();
    await using screen = await render(
      <>
        <ForkHistorySwipeNavigation />
        <SpaceSwipeArea onSwitch={onSwitch} canGo={(direction) => direction === 1} />
      </>,
    );
    const area = screen.container.querySelector('[data-testid="space-swipe"]')!;

    swipe(area, [-40, -40, -40, 0]);

    expect(onSwitch).not.toHaveBeenCalled();
    expect(navigateHistory).not.toHaveBeenCalled();
  },
);
