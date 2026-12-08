import { P } from "./patience.mjs";

/**
 * Runs `act` and answers the first POST to `path` that `match` takes: its status and JSON body, read
 * on the way through a route. A body asked of the browser afterwards can already be gone from its
 * inspector cache ("Request content was evicted", T2302). Redirects are not followed: the status
 * is the POST's own.
 */
export async function receipt(page, path, act, match) {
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
    if (taken || request.method() !== "POST") return route.fallback();
    // The body is read only when a matcher asks for it; one that is not JSON is not this one's.
    if (match) {
      let body;
      try {
        body = request.postDataJSON();
      } catch {
        return route.fallback();
      }
      if (!match(body)) return route.fallback();
    }
    taken = true;
    let response;
    try {
      response = await route.fetch({ timeout: 60000 * P, maxRedirects: 0 });
    } catch (error) {
      await route.abort().catch(() => {});
      return settle(error);
    }
    // The response's body is let go once it is read, whatever happened, so a long walk does not
    // hold every answer it has seen (T2356).
    try {
      // Studio gets the answer as it came, whatever it is; only then is its body read.
      try {
        await route.fulfill({ response });
      } catch (error) {
        return settle(new Error(`Studio did not get the answer to ${path}: ${error.message}`));
      }
      const status = response.status();
      try {
        settle(undefined, { status, body: await response.json() });
      } catch {
        const text = await response.text().catch(() => "");
        settle(new Error(`${path} answered ${status}, not JSON: ${text.slice(0, 200)}`));
      }
    } finally {
      await response.dispose().catch(() => {});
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
