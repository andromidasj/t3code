/** The attribute of the thread's ask panel. */
const ASK_PANEL = "[data-fork-ask-panel]";

let beganInPanel = false;
let lastDetail = Infinity;

// A click in the panel can open the next thread, or its next question, under the pointer. The
// second click of a double-click was meant for what the first one hit, so it reaches nothing.
// iPad Safari can drop a quick pair's first tap: the lone second then counts as a first.
if (typeof window !== "undefined") {
  window.addEventListener(
    "click",
    (event) => {
      const inPanel = event.target instanceof Element && event.target.closest(ASK_PANEL) !== null;
      const second = event.detail > 1 && event.detail > lastDetail;
      lastDetail = event.detail;
      if (!second) beganInPanel = inPanel;
      else if (beganInPanel || inPanel) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
}
