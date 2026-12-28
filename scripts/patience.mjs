// How long the browser checks' waits are, times TEST_PATIENCE (the gate sets it from the
// machine's load, 1 to 3): a check that waits a minute on a quiet machine waits three under
// load, so a slow answer is not read as a failure.
export const P = Math.max(1, Number(process.env.TEST_PATIENCE) || 1);

/**
 * Waits until a server this check started answers the address with a success, two minutes (times P)
 * at most; whether it did. Each try is bounded, so a server that takes the connection and never
 * answers cannot hold the run, but generously: a dev server's first answer compiles the app, and a
 * try cut off at two seconds on a loaded machine was never the one that got it (T3581).
 * `gone` says the server has ended, when the caller can tell: nothing is left to wait for.
 */
export async function answers(
  url,
  { seconds = 120 * P, tryMs = 15_000 * P, gone = () => false } = {},
) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end && !gone()) {
    try {
      const signal = AbortSignal.timeout(Math.max(1, Math.min(tryMs, end - Date.now())));
      if ((await fetch(url, { signal })).ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}
