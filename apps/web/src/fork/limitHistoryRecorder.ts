/** Long enough for the app to be on screen and its computers connected. */
const START_AFTER = 60_000;

/** Records usage limits for the Usage page's charts. Loaded late, so startup carries none of it. */
export function startLimitHistoryRecorder() {
  setTimeout(() => {
    import("../state/limitHistory").then(
      ({ startLimitHistory }) => startLimitHistory(),
      (error: unknown) => console.error("Could not start recording limit history.", error),
    );
  }, START_AFTER);
}
