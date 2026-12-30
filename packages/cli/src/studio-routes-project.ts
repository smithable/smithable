import { cardTexts } from "./card.js";
import { backFromFix } from "./fix-open.js";
import { modelUsage } from "./model-usage.js";
import { ownCode } from "./own-code.js";
import { studioToken } from "./secrets.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { labAdmin } from "./studio-routes-content.js";

/** The project as the page reads it, the model usage and the app card. True when one answered. */
export async function projectRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, res, url, json } = x;
  const { dir, host, state, tell } = ctx;
  if (url.pathname === "/api/model-usage" && req.method === "GET") {
    res.setHeader("Cache-Control", "no-store");
    return json((await modelUsage()) ?? {});
  }
  if (url.pathname === "/api/project") {
    // Back from a held fix's branch: the dev data as it was before it (fix-open.ts), said.
    let reopenWarning = "";
    if (
      backFromFix(dir, (line) => {
        reopenWarning = ` ${line}`;
      })
    ) {
      tell(
        `The dev data is back as it was before the fix was opened: what changed in it while the fix was open is gone.${reopenWarning}`,
      );
    }
    // The one-time notice stays until Builder says it showed it (/api/notice/seen), so a read
    // that is not the page's (the release smoke's probe) does not take it (T1599).
    return json({ ...state(), admin: labAdmin(req.headers, host, studioToken()) });
  }
  // The app card, written from the spec files as `smithable card` writes it (A 233).
  if (url.pathname === "/api/card" && req.method === "GET") return json(cardTexts(dir));
  // The owner's own code, as `smithable own --list` writes it: paths, never contents.
  if (url.pathname === "/api/own-code" && req.method === "GET") return json(ownCode(dir));
  return false;
}
