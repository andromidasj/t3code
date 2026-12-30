// One machine that stops answering mustn't hold up every other machine's Board.
const READ_TIMEOUT_MS = 10_000;

export function withTimeout<T>(
  promise: Promise<T>,
  fallback: T,
  ms: number = READ_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
