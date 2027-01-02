import type { ServerResponse } from "node:http";
import type { GuardedRequest, Middleware } from "./preview-guard.js";

/** How long the page asks again by itself, and how often. */
export const ASKING = { every: 500, for: 8000 };

/**
 * Studio's page in place of an app's raw error (T7326): it asks for its own address until the app
 * answers, then loads it; after a few seconds it says so, with a button. Those seconds are kept over
 * its own reloads, so an app that answers it and never the browser is not loaded again for ever.
 */
export const ASKING_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Preview</title>
<style>
:root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; }
body { min-height: 100vh; margin: 0; display: grid; place-content: center; justify-items: center; gap: 1rem; padding: 1.5rem; box-sizing: border-box; text-align: center; }
p { margin: 0; max-width: 26rem; }
button { font: inherit; padding: 0.5rem 1rem; }
</style>
</head>
<body>
<p role="status">The preview is catching up…</p>
<button type="button" hidden>Try again</button>
<script>
const words = document.querySelector("p");
const button = document.querySelector("button");
const KEY = "smithable:asking:" + location.pathname;
let until = Date.now() + ${ASKING.for};
let stored = true;
try {
  const kept = Number(sessionStorage.getItem(KEY));
  if (kept > Date.now() - ${ASKING.for}) until = kept;
  sessionStorage.setItem(KEY, until);
} catch {
  stored = false;
}
button.onclick = () => {
  if (stored) sessionStorage.removeItem(KEY);
  location.reload();
};
let over = false;
const say = () => {
  over = true;
  words.textContent = "The app could not show this page just now. Nothing you have made is lost.";
  button.hidden = false;
};
const late = setTimeout(say, until - Date.now());
const ask = async () => {
  if (over) return;
  const answered = await fetch(location.href, { cache: "no-store", headers: { accept: "text/html" } })
    .then((r) => r.status < 500, () => false);
  if (answered) {
    if (!stored) return say();
    clearTimeout(late);
    return location.reload();
  }
  if (!over) setTimeout(ask, ${ASKING.every});
};
setTimeout(ask, ${ASKING.every});
</script>
</body>
</html>
`;

/** A page being opened, in a tab or a frame: not what a page fetches. */
function opensPage(req: GuardedRequest & { method?: string }): boolean {
  if (req.method !== "GET") return false;
  const to = req.headers["sec-fetch-dest"];
  if (to !== undefined) return to === "document" || to === "iframe";
  return String(req.headers.accept ?? "").includes("text/html");
}

/** The server's own words for an error nothing caught (h3's), by the first part of its body. */
function isRaw(part: unknown): boolean {
  if (typeof part !== "string" && !(part instanceof Uint8Array)) return false;
  try {
    return JSON.parse(Buffer.from(part as string).toString())?.unhandled === true;
  } catch {
    return false;
  }
}

/**
 * An error the app's server did not catch, such as a file met while it was being changed, is
 * answered as raw JSON. Where a page was asked for, Studio's own page goes out in its place, with
 * the same status. Only the head of a JSON 500 waits, until the first part of its body tells whose
 * it is; an app's own answer is then written by Node's own functions, as it came.
 */
export const rawErrorsAsPage: Middleware = (req, res, next) => {
  if (!opensPage(req)) return next();
  const answer = res as unknown as ServerResponse;
  const { writeHead, write, end, flushHeaders } = answer;
  type Call = (...args: unknown[]) => unknown;
  const begin = writeHead as Call;
  answer.writeHead = ((...head: unknown[]) => {
    const json = /"content-type"[,:]"application\/json/i.test(JSON.stringify(head.slice(1)));
    if (head[0] !== 500 || !json) return begin.apply(answer, head);
    const first = (go: Call) =>
      ((...args: unknown[]) => {
        if (!isRaw(args[0])) {
          Object.assign(answer, { writeHead, write, end, flushHeaders });
          begin.apply(answer, head);
          return go.apply(answer, args);
        }
        // What is still written of the raw answer goes nowhere, and its writer is told it is done.
        const rest = (...more: unknown[]) => {
          const done = more.findLast((arg) => typeof arg === "function") as Call | undefined;
          if (done) process.nextTick(done);
          return true;
        };
        Object.assign(answer, { writeHead, flushHeaders, write: rest, end: rest });
        for (const name of ["content-length", "content-encoding"]) answer.removeHeader(name);
        begin.call(answer, 500, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        });
        end.call(answer, ASKING_PAGE, "utf8");
        return rest(...args);
      }) as never;
    answer.write = first(write as Call);
    answer.end = first(end as Call);
    answer.flushHeaders = () => {};
    return answer;
  }) as ServerResponse["writeHead"];
  next();
};
