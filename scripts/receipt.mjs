import { P } from "./patience.mjs";

/**
 * Runs `act` and answers the first POST to `path` that `match` takes: its status and JSON body, read
 * on the way through a route. A body asked of the browser afterwards can already be gone from its
 * inspector cache ("Request content was evicted", T2302). Redirects are not followed: the status
 * is the POST's own.
 */
export async function receipt(page, path, act, match = () => true) {
  const url = (at) => at.pathname === path;
  let taken = false;
  let settle;
  const got = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no POST to ${path} was answered`)), 60000 * P);
    settle = (error, value) => {
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
  });
  // Seen below; without this a failure while `act` still runs would end the whole check.
  got.catch(() => {});
  const handler = async (route) => {
    const request = route.request();
    if (taken || request.method() !== "POST" || !match(request.postDataJSON()))
      return route.fallback();
    taken = true;
    try {
      const response = await route.fetch({ timeout: 60000 * P, maxRedirects: 0 });
      const body = await response.json();
      await route.fulfill({ response });
      settle(undefined, { status: response.status(), body });
    } catch (error) {
      await route.abort().catch(() => {});
      settle(error);
    }
  };
  await page.route(url, handler);
  try {
    await act();
    return await got;
  } finally {
    settle(new Error(`the step that posts to ${path} failed`));
    await page.unroute(url, handler);
  }
}
