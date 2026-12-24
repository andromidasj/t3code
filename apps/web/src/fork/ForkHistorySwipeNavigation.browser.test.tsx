import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { ForkHistorySwipeNavigation } from "./ForkHistorySwipeNavigation";
import { updateForkSettings } from "./forkSettings";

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
