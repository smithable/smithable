import { hostedLevel } from "./hosted-level.js";
import type { Outcome } from "./op.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { upgrade } from "./upgrade.js";

/**
 * Update the app (POST /api/update): `smithable upgrade` for a person in Studio, a change of its own
 * and never a part of theirs. What it would delete or change in their records, or let visitors read
 * from then on, is asked first, by the digest of exactly that, with nothing kept until the yes. True when it answered.
 */
export async function updateRoute(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  if (req.method !== "POST" || url.pathname !== "/api/update") return false;
  // The hosted service brings updates its own way: none is started from its Studio yet.
  if (ctx.home || hostedLevel())
    return json({ ok: false, output: "This app cannot be updated from here." }, 403);
  const { dir, installed, capture, restored } = ctx;
  const { confirmationDigest } = await body();
  const packages = installed();
  const outcome: Outcome = {};
  let confirmation: { digest: string; impact: string } | undefined;
  let swapped = false;
  ctx.runtimeChecking?.(true);
  try {
    const result = await capture((io) =>
      upgrade(
        dir,
        io,
        { cutOffApart: true, outcome },
        {
          ...(typeof confirmationDigest === "string" ? { agreed: confirmationDigest } : {}),
          onPackages: () => {
            swapped = true;
          },
          offer: (digest, { records, reading }) => {
            // The app's start says this for one that has no Undo.
            const goes = records?.replace(
              /, and (?:they do|what they were does) not come back/g,
              "",
            );
            confirmation = {
              digest,
              impact: [
                ...(reading ? [reading] : []),
                goes
                  ? `Updating the app ${goes}. It was tried on a copy: your records are as they were, and the app is not updated yet. If you update it, Undo brings back what goes, until you make another change.`
                  : "The app is not updated yet.",
              ].join(" "),
            };
          },
        },
      ),
    );
    // Also after a stop: the running app may have met the update's files before they went back.
    // Its packages were others for a while then: with those named as before, it starts again.
    void restored(swapped ? "" : packages);
    return json({
      ...result,
      ...outcome,
      ...(confirmation ? { confirmation } : {}),
      ...(!result.ok && !confirmation && !outcome.cutOff ? { failed: true } : {}),
    });
  } finally {
    ctx.runtimeChecking?.(false);
  }
}
