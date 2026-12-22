/**
 * A route handler that may hold a request, and its removal. Playwright answers a request still in a
 * handler's hands when the page's last route is removed, and the handler's own answer then throws
 * "Route is already handled!" outside every step: the run ended on that, without the failure that
 * had led to the removal (T4719). So the removal waits until each held request has its answer; let
 * what they wait for go first.
 */
export function heldRoute(answer, limit = 30000) {
  const going = new Set();
  const handler = (route) => {
    const answering = answer(route);
    going.add(answering);
    const done = () => going.delete(answering);
    answering.then(done, done);
    return answering;
  };
  handler.remove = async (page, url) => {
    // One that comes while the others are waited for is waited for too, but one that never gets its
    // answer must not hold the walk. Neither may take the place of the step's own failure: said only.
    const until = Date.now() + limit;
    while (going.size && Date.now() < until) {
      let timer;
      const late = new Promise((resolve) => {
        timer = setTimeout(resolve, until - Date.now());
      });
      await Promise.race([Promise.allSettled(going), late]);
      clearTimeout(timer);
    }
    if (going.size) console.error(`${url}: ${going.size} held without an answer for ${limit} ms`);
    await page.unroute(url, handler).catch((error) => {
      if (!page.isClosed()) console.error(`${url}: the route stays: ${error.message}`);
    });
  };
  return handler;
}
