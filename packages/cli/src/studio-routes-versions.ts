import {
  closeOldVersion,
  OLD_HOST,
  openOldVersion,
  openVersion,
  SUPERSEDED,
} from "./old-version.js";
import type { Outcome } from "./op-flags.js";
import { restore } from "./restore.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { warmPreview } from "./warm.js";

/**
 * An old version's routes: open one as a copy, close it, say which is open, and apply one.
 * True when one answered.
 */
export async function versionRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir, lookKey, log, oldVersions, installed, capture, restored } = ctx;
  // An old version, as a copy (old-version-preview.md): open one, close it, or say which is.
  // Its writing methods pass refusal() above like every other route: Studio's header, JSON,
  // its own origin, and the token behind a proxy.
  if (url.pathname === "/api/old-version") {
    if (req.method === "DELETE") {
      closeOldVersion(dir);
      return json({ ok: true });
    }
    if (req.method === "GET") {
      const open = openVersion(dir);
      return json(open ? { ...open, url: `http://${OLD_HOST}:${open.port}` } : {});
    }
    if (req.method === "POST") {
      if (!oldVersions)
        return json(
          {
            ok: false,
            message: "An old version cannot be opened in a hosted workspace yet.",
          },
          409,
        );
      const { commit } = await body();
      if (typeof commit !== "string" || !/^[0-9a-f]{7,40}$/.test(commit))
        return json({ ok: false, message: "There is no such change." }, 400);
      let open: Awaited<ReturnType<typeof openOldVersion>>;
      try {
        // A newer request, or closing, stops this one's commands and removes its folders.
        open = await openOldVersion(dir, commit, {
          lookKey,
          log,
          studioOrigin: new URL(req.headers.origin ?? `http://${req.headers.host}`).origin,
        });
      } catch (error) {
        const message = (error as Error).message;
        return json({ ok: false, message }, message === SUPERSEDED ? 409 : 500);
      }
      try {
        const address = open.url;
        await warmPreview(address, log, undefined, undefined, ctx.previewClosed);
        // Another was asked for, or it was closed, while it started: not what is waited for.
        const gone = open.child.exitCode !== null || open.child.signalCode !== null;
        if (openVersion(dir)?.commit !== open.commit || gone)
          return json({ ok: false, message: SUPERSEDED }, 409);
        return json({
          ok: true,
          commit: open.commit,
          url: address,
          data: open.data,
          pictures: open.pictures,
          closeKey: open.closeKey,
        });
      } catch (error) {
        return json({ ok: false, message: (error as Error).message }, 500);
      }
    }
  }
  if (req.method === "POST" && url.pathname === "/api/apply-version") {
    if (!oldVersions)
      return json({ ok: false, output: "Studio cannot apply an old version here." }, 409);
    const { commit, revision, confirm, plan } = await body();
    if (
      typeof commit !== "string" ||
      !/^[0-9a-f]{40}$/.test(commit) ||
      typeof revision !== "string" ||
      !/^[0-9a-f]{64}$/.test(revision) ||
      typeof confirm !== "boolean" ||
      (confirm && (typeof plan !== "string" || !/^[0-9a-f]{12}$/.test(plan)))
    )
      return json({ ok: false, output: "Review the version's plan before applying it." }, 400);
    let review: { output: string; plan?: string } | undefined;
    const outcome: Outcome = {};
    const packages = installed();
    const result = await capture((io) =>
      restore(dir, io, commit, {
        check: !confirm,
        yes: confirm,
        expectedRevision: revision,
        outcome,
        cutOffApart: true,
        ...(confirm && typeof plan === "string" ? { plan } : {}),
        studio: (value) => {
          review = value;
        },
      }),
    );
    if (review) return json({ ok: false, ...review, changed: confirm });
    if (result.ok && confirm) restored(packages);
    return json({
      ...result,
      ...(outcome.cutOff ? { cutOff: outcome.cutOff } : {}),
      ...(outcome.recovered ? { recovered: outcome.recovered } : {}),
    });
  }
  return false;
}
