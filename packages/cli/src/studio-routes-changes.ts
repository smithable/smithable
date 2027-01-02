import type { Verification } from "@smithable/core";
import { nameMilestone } from "./milestones.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { environment, readKept, verify } from "./verify.js";

/** The Changes window's: milestones, each change's verification, Test it. True when one answered. */
export async function changesRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir } = ctx;
  // A change named as a milestone, renamed, or (an empty name) unnamed (A 232).
  if (req.method === "POST" && url.pathname === "/api/milestone") {
    const { change, name } = await body();
    if (typeof change !== "string" || typeof name !== "string")
      return json({ ok: false, output: "A milestone needs a change and a name." }, 400);
    return json(nameMilestone(dir, change, name));
  }
  // Each change's verification as kept for its revision (change-verified.md §5.2): Studio's
  // own, else the command line's; a revision with none is left out.
  if (req.method === "POST" && url.pathname === "/api/verified") {
    const { ids } = await body();
    const found: Record<string, Verification> = {};
    const where = environment("studio").where;
    for (const id of Array.isArray(ids) ? ids.slice(0, 60) : []) {
      if (typeof id !== "string" || !/^[0-9a-f]{40}$/.test(id)) continue;
      const v =
        readKept(dir, id, where) ?? (where === "studio" ? readKept(dir, id, "local") : undefined);
      if (v) found[id] = v;
    }
    return json(found);
  }
  // "Test it": the next depth on the newest revision, kept beside its result.
  if (req.method === "POST" && url.pathname === "/api/verify") {
    const { depth } = await body();
    if (depth !== "tests" && depth !== "browser")
      return json({ ok: false, output: "Test it runs depth tests or browser." }, 400);
    // The result on stdout alone, its words for a refusal on stderr.
    const out: string[] = [];
    const err: string[] = [];
    const code = verify(
      dir,
      { out: (t) => out.push(t), err: (t) => err.push(t) },
      { depth, json: true, where: "studio" },
    );
    let verification: Verification | undefined;
    try {
      verification = JSON.parse(out.join(""));
    } catch {}
    return json({
      ok: code === 0,
      ...(verification ? { verification } : { output: err.join("").trim() }),
    });
  }
  return false;
}
