import type { ServerResponse } from "node:http";
import type { GuardedRequest, Middleware } from "./preview-guard.js";

/** How long the page asks again by itself, and how often. */
export const ASKING = { every: 500, for: 8000 };

/**
 * Studio's page in place of an app's raw error (T7326): it asks for its own address until the app
 * answers, then loads it; after a few seconds it says so, with a button.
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
button.onclick = () => location.reload();
const until = Date.now() + ${ASKING.for};
const ask = async () => {
  const answered = await fetch(location.href, { cache: "no-store", headers: { accept: "text/html" } })
    .then((r) => r.status < 500, () => false);
  if (answered) return location.reload();
  if (Date.now() < until) return setTimeout(ask, ${ASKING.every});
  words.textContent = "The app could not show this page just now. Nothing you have made is lost.";
  button.hidden = false;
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

/**
 * An error the app's server did not catch, such as a file met while it was being changed, is
 * answered as raw JSON. Where a page was asked for, Studio's own page goes out in its place, with
 * the same status; every other answer passes untouched.
 */
export const rawErrorsAsPage: Middleware = (req, res, next) => {
  if (!opensPage(req)) return next();
  const answer = res as unknown as ServerResponse;
  const { writeHead, end } = answer;
  const begin = writeHead as (...args: unknown[]) => ServerResponse;
  answer.writeHead = ((...head: unknown[]) => {
    const json = /"content-type"[,:]"application\/json/i.test(JSON.stringify(head.slice(1)));
    if (head[0] !== 500 || !json) return begin.apply(answer, head);
    // Its body tells whether it is the server's own; an app's own JSON goes out as it came.
    const body: Buffer[] = [];
    const keep = (part: unknown) => {
      if (typeof part === "string" || part instanceof Uint8Array) body.push(Buffer.from(part));
    };
    answer.write = ((part: unknown) => {
      keep(part);
      return true;
    }) as ServerResponse["write"];
    answer.end = ((...args: unknown[]) => {
      keep(args[0]);
      const raw = Buffer.concat(body);
      const own = raw.includes('"unhandled":true');
      if (own)
        begin.call(answer, 500, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        });
      else begin.apply(answer, head);
      const done = args.find((arg) => typeof arg === "function") as (() => void) | undefined;
      // The end Node has of its own writes by itself, not through the one above.
      return end.call(answer, own ? ASKING_PAGE : raw, "utf8", done);
    }) as ServerResponse["end"];
    return answer;
  }) as ServerResponse["writeHead"];
  next();
};
