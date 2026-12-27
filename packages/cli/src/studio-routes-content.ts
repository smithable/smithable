import type { IncomingMessage } from "node:http";
import { customize } from "./customize.js";
import type { Io } from "./io.js";
import type { Outcome } from "./op-flags.js";
import { labOf, proposalOf, reloadPicture, reloadSamples, reloadTexts } from "./proposal.js";
import type { UpdateFirst } from "./runtime-preflight.js";
import { studioToken } from "./secrets.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { translate } from "./translate.js";

/**
 * Whether the person is an administrator, for the content lab (T2471). On a person's own machine
 * Studio has one person and no sign-in: whoever runs it. Behind the service, only when the
 * service says so with its own header, which it sets for an administrator and strips from what
 * the browser sends; Studio trusts it only with its token set, so nobody reaching Studio
 * directly can claim it (with --insecure, nobody is an administrator).
 */
export const labAdmin = (
  headers: IncomingMessage["headers"],
  host: string | undefined,
  token: string | undefined,
): boolean => !host || (Boolean(token) && headers["x-smithable-service-admin"] === "1");

/**
 * Changes made by one command: a page customized, a language translated, the content view's
 * pictures and samples, and the content lab's texts. True when one answered.
 */
export async function contentRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir, host, capture, changed, restored } = ctx;
  /** A change made by one command, answered with its output; the preview follows when it went through. */
  const changeBy = async (fn: (io: Io, update: UpdateFirst) => number | Promise<number>) => {
    const packages = ctx.installed();
    const outcome: Outcome = {};
    const { runtimeChecking, runtimeProgress } = ctx;
    const result = await capture((io) => fn(io, { outcome, runtimeChecking, runtimeProgress }));
    // An update made first is there also when the change itself stopped.
    if (outcome.runtime) restored(packages);
    else if (result.ok) changed({});
    return json({
      ...result,
      ...(outcome.runtime ? { runtime: outcome.runtime } : {}),
      ...(outcome.cutOff ? { cutOff: outcome.cutOff } : {}),
      ...(outcome.recovered ? { recovered: outcome.recovered } : {}),
    });
  };
  if (req.method === "POST" && url.pathname === "/api/customize") {
    const { page } = await body();
    return await changeBy((io, update) =>
      customize(dir, io, `page:${String(page)}`, undefined, update, {
        outcome: update.outcome,
        cutOffApart: true,
      }),
    );
  }
  // A language's empty texts drafted by the configured model, as one change.
  if (req.method === "POST" && url.pathname === "/api/translate") {
    const { language } = await body();
    return await changeBy((io, { outcome }) =>
      translate(dir, io, String(language), { outcome, cutOffApart: true }),
    );
  }
  // The content view (T2344): what the proposal placed, and a slot's next picture.
  if (req.method === "GET" && url.pathname === "/api/proposal") return json(proposalOf(dir));
  if (req.method === "POST" && url.pathname === "/api/proposal/picture") {
    const { file } = await body();
    return await changeBy((io, update) => reloadPicture(dir, io, String(file), { update }));
  }
  if (req.method === "POST" && url.pathname === "/api/proposal/samples") {
    const { model } = await body();
    return await changeBy((io, update) => reloadSamples(dir, io, String(model), { update }));
  }
  // The content lab (T2471): administrators only, its endpoints refuse anyone else.
  if (url.pathname.startsWith("/api/lab")) {
    if (!labAdmin(req.headers, host, studioToken()))
      return json({ ok: false, output: "The content lab is for administrators." }, 403);
    if (req.method === "GET" && url.pathname === "/api/lab") return json(labOf(dir));
    if (req.method === "POST" && url.pathname === "/api/lab/texts") {
      const { page, section } = await body();
      return await changeBy((io, { outcome }) =>
        reloadTexts(dir, io, String(page), section === undefined ? undefined : String(section), {
          outcome,
        }),
      );
    }
  }
  return false;
}
