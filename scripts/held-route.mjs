/**
 * A route handler that may hold a request, and its removal. Playwright answers a request still in a
 * handler's hands when the page's last route is removed, and the handler's own answer then throws
 * "Route is already handled!" outside every step: the run ended on that, without the failure that
 * had led to the removal (T4719). So the removal waits until each held request has its answer; let
 * what they wait for go first.
 */
export function heldRoute(answer, limit = 30000) {
  const going = new Set();
  let removed = false;
  const handler = (route) => {
    const answering = answer(route);
    going.add(answering);
    const done = () => going.delete(answering);
    answering.then(done, done);
    // An answer that comes after the removal gave up on it finds its route answered: no failure.
    return answering.catch((error) => {
      if (!removed) throw error;
    });
  };
  /** Whether it was over within the limit. */
  const inTime = async (work) => {
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, limit, false);
    });
    return Promise.race([work.then(() => true), late]).finally(() => clearTimeout(timer));
  };
  // One that comes while the others are waited for is waited for too.
  const answered = async () => {
    while (going.size && !removed) await Promise.allSettled(going);
  };
  // What goes wrong here is said only: it must not hold the walk, nor take the place of the step's
  // own failure.
  handler.remove = async (page, url) => {
    if (!(await inTime(answered())))
      console.error(`${url}: ${going.size} held without an answer for ${limit} ms`);
    removed = true;
    const unrouted = page.unroute(url, handler).catch((error) => {
      if (!page.isClosed()) console.error(`${url}: the route stays: ${error.message}`);
    });
    if (!(await inTime(unrouted))) console.error(`${url}: the route's removal did not end`);
  };
  return handler;
}
