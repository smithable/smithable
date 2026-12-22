/**
 * A route handler that may hold a request, and its removal. Playwright answers a request still in a
 * handler's hands when the page's last route is removed, and the handler's own answer then throws
 * "Route is already handled!" outside every step: the run ended on that, without the failure that
 * had led to the removal (T4719). So the removal waits until each held request has its answer; let
 * what they wait for go first.
 */
export function heldRoute(answer) {
  const going = new Set();
  const handler = (route) => {
    const answering = answer(route);
    going.add(answering);
    const done = () => going.delete(answering);
    answering.then(done, done);
    return answering;
  };
  handler.remove = async (page, url) => {
    await Promise.allSettled(going);
    await page.unroute(url, handler);
  };
  return handler;
}
