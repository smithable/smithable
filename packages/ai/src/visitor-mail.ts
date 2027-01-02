// What a draft says of a mail no visitor gets (T7337). A draft set up "Order received", to the address
// on the order, and said that the customer gets a confirmation; the app does not mail the address on a
// record when a visitor sends it. The mail stays, since it goes for what somebody signed in adds, and
// the draft says last, after all it chose, who gets none. It goes by what the app has, never by reading
// the model's sentences, so its line says that it holds whatever else is said.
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

/** A draft's choices, and last, where its visitors never get a mail it has, one that says so. */
export function visitorsUntold(files: ProjectFiles, assumptions: Assumption[]): Assumption[] {
  const { ir } = validateSpec({ path: "smithable.yml", text: files.spec });
  if (!ir) return assumptions;
  const auth =
    files.auth === undefined
      ? undefined
      : validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth;
  // An auth file that does not hold says nothing of who visits.
  if (files.auth !== undefined && !auth) return assumptions;
  const untold = untoldVisitors(ir, auth).filter(({ entry }) =>
    channelsOf(entry)?.includes("mail"),
  );
  if (!untold.length) return assumptions;
  const said = untold.map(({ entry, model }) => {
    const what = article(humanize(model.name).toLowerCase());
    const staff = auth && modelAccess(model, auth).create.roles.length > 0;
    return `A visitor who sends ${what} does not get the mail “${humanize(entry.name)}”.${staff ? ` It goes only for ${what} that somebody signed in adds.` : ""}`;
  });
  return [
    ...assumptions,
    {
      part: "visitors",
      question: "E-mail in this app, whatever else is said here",
      chosen: `${said.join(" ")} When a visitor sends such a one, the app does not write to the address typed on it, so that nobody can make it write to a stranger.`,
      options: [],
    },
  ];
}
