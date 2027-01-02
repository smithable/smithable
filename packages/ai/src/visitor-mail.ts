// What a draft says of a mail no visitor gets (T7337). A draft set up "Order received", to the address
// on the order, and said that the customer gets a confirmation; the app does not mail the address on a
// record when a visitor sends it. The mail stays, since it goes for what somebody signed in adds, and the draft says first who
// gets none. It goes by what the app has, never by reading the model's sentences: the guidance asks the
// model not to promise it.
import {
  article,
  channelsOf,
  humanize,
  modelAccess,
  type ProjectFiles,
  untoldVisitors,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import type { Assumption } from "./draft.js";

/** A draft's choices, with one in front for each mail that its visitors never get. */
export function visitorsUntold(files: ProjectFiles, assumptions: Assumption[]): Assumption[] {
  const { ir } = validateSpec({ path: "smithable.yml", text: files.spec });
  if (!ir) return assumptions;
  const auth =
    files.auth === undefined
      ? undefined
      : validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth;
  // An auth file that does not hold says nothing of who visits.
  if (files.auth !== undefined && !auth) return assumptions;
  const said = untoldVisitors(ir, auth)
    .filter(({ entry }) => channelsOf(entry)?.includes("mail"))
    .map(({ entry, model }): Assumption => {
      const what = article(humanize(model.name).toLowerCase());
      const staff = auth && modelAccess(model, auth).create.roles.length > 0;
      return {
        part: "visitors",
        question: `Does a visitor who sends ${what} get the mail “${humanize(entry.name)}”?`,
        chosen: `No. When a visitor sends one, the app does not write to the address typed on it, so that nobody can make it write to a stranger.${staff ? ` The mail goes only for ${what} that somebody signed in adds.` : ""}`,
        options: [],
      };
    });
  return [...said, ...assumptions];
}
