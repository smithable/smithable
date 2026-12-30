import { rememberBeforeFix } from "./fix-open.js";
import { changeRefusal, git, gitUnusable, ownRepository } from "./git.js";
import { withProjectMutationSync } from "./project-mutation.js";
import type { Exchange, StudioContext } from "./studio-context.js";

/** A held fix opened on its branch (POST /api/fix/open). True when it answered. */
export async function fixRoute(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir, installed, restored } = ctx;
  // A held fix (fixes-reach-apps §5, A 245): the upgraded version the service kept as
  // refs/smithable/fix/<id> when the app's own code no longer fit it, opened on a branch of its
  // own (made once, kept after) to repair src/custom/ and publish as any change.
  if (req.method === "POST" && url.pathname === "/api/fix/open") {
    const { id } = await body();
    if (typeof id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
      return json({ ok: false, message: "There is no such fix." }, 400);
    return withProjectMutationSync(dir, (dir) => {
      const ref = `refs/smithable/fix/${id}`;
      const branch = `fix/${id}`;
      const missing = { ok: false, message: `This project has no held version for the fix ${id}.` };
      // Without its own history Git may answer for one above: nothing is read or opened there.
      if (!ownRepository(dir)) {
        const why = gitUnusable(dir);
        return why ? json({ ok: false, message: why }, 409) : json(missing, 404);
      }
      const held = git(dir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).ok;
      const there = git(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).ok;
      // The service removes a held version's ref once a newer rebuild replaces it (A 247); the
      // owner's branch stays, and opens as they left it, saying so.
      if (!held && !there) return json(missing, 404);
      if (git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]).out.trim() === branch)
        return json({ ok: true, branch, ...(held ? {} : { replaced: true }) });
      const dirty = changeRefusal(dir, "before the fix is opened");
      if (dirty) return json({ ok: false, message: dirty }, 409);
      const packages = installed();
      // Today's dev data kept, so the held version's migrations go when the owner leaves.
      rememberBeforeFix(dir, branch);
      // The branch as the owner left it when it is there already; else made at the held version.
      const done = git(dir, there ? ["checkout", branch] : ["checkout", "-b", branch, ref]);
      if (!done.ok) return json({ ok: false, message: done.out.trim() }, 500);
      restored(packages);
      // The owner's branch from an earlier held version, when the service has held a newer one.
      const newer = there && held && !git(dir, ["merge-base", "--is-ancestor", ref, branch]).ok;
      return json({
        ok: true,
        branch,
        ...(newer ? { newer: true } : {}),
        ...(held ? {} : { replaced: true }),
      });
    });
  }
  return false;
}
