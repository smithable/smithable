import { hostedLevel } from "./hosted-level.js";
import { readOutbox } from "./outbox.js";
import { releaseReview } from "./release-review.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { keptNow } from "./verify.js";

/** What Studio's panels read: release review, logs, outbox, sample users. True when one answered. */
export async function panelRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json } = x;
  const { dir, home, logs, people } = ctx;
  if (url.pathname === "/api/release-review" && req.method === "GET") {
    const hosted = Boolean(home || hostedLevel());
    return json({ ...releaseReview(dir, { hosted }), kept: keptNow(dir, hosted) });
  }
  if (url.pathname === "/api/logs") return json(logs);
  // What the preview kept instead of sending: invitations, sign-in codes, notifications.
  if (url.pathname === "/api/outbox") return json(readOutbox(dir));
  // The sample users, what they did and whether they run (Studio's People panel).
  if (url.pathname === "/api/people" && req.method === "GET") {
    // Watching them is using Studio: an open panel keeps them going.
    people.touch();
    return json(people.state());
  }
  return false;
}

/** The sample users run, paused, stepped or cleared (POST /api/people). True when it answered. */
export async function peopleRoute(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { people } = ctx;
  // The sample users act in the preview, not on the spec: they may be paused at any time.
  if (req.method === "POST" && url.pathname === "/api/people") {
    const { do: what, mode } = await body();
    if (what === "run") people.start();
    else if (what === "fast") people.start(true);
    // Trying everything (sample-users.md §3a): the coverage walk, in the preview only.
    else if (what === "everything") people.start(true, "everything");
    else if (what === "pause") people.pause();
    else if (what === "step") await people.step(mode === "everything" ? "everything" : "sensible");
    else if (what === "clear") people.clear();
    else return json({ ok: false, output: "Run, fast, everything, pause, step or clear." }, 400);
    return json(people.state());
  }
  return false;
}
