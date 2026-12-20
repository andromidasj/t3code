import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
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
function SpaceSwipeArea(props: { readonly onSwitch: (direction: -1 | 1) => void }) {
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  useSpaceSwipe(frame, { enabled: true, canGo: () => true, onSwitch: props.onSwitch });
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
