// Runs one job at a time and always finishes on the newest input. Pure, so it is tested
// without a phone.

/**
 * Wraps `job` so it never runs twice at once. A call made while it is running is not started
 * alongside it: the newest such input is kept, and run once the current run ends. Inputs in
 * between are dropped, because only the latest state matters. The returned promise settles
 * when the input it was given, or a newer one that replaced it, has been run.
 */
export function serial<T>(job: (input: T) => Promise<void>): (input: T) => Promise<void> {
  let running: Promise<void> | null = null;
  let next: { input: T; waiters: (() => void)[] } | null = null;

  const drain = async (input: T) => {
    try {
      await job(input);
    } catch {
      // A failed run leaves the next one to try again.
    }
    while (next) {
      const { input: newest, waiters } = next;
      next = null;
      try {
        await job(newest);
      } catch {
        // As above.
      }
      waiters.forEach((done) => done());
    }
    running = null;
  };

  return (input: T) => {
    if (!running) {
      running = drain(input);
      return running;
    }
    return new Promise<void>((done) => {
      next = { input, waiters: [...(next?.waiters ?? []), done] };
    });
  };
}
