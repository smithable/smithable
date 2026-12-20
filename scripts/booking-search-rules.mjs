// What scripts/booking-search.mjs decides without a browser, apart from it so that each rule can be tested alone (T3817).

/** The class a run would like to measure, as the text of its button reads. */
export const PREFERRED = /Power flow[\s\S]*17:30/;

/** The preferred classes first, the others in the order the page lists them. */
export function rank(sessions, preferred = PREFERRED) {
  return [
    ...sessions.filter((s) => preferred.test(s.text)),
    ...sessions.filter((s) => !preferred.test(s.text)),
  ];
}

/**
 * The first class that can still be booked, chosen once for a whole run: this week's, then the next week's (the
 * seed puts every class in both), so a run after Thursday 17:30 does not wait for a class that has started.
 * `list(week)` gives the classes of that week as `{ title, text, index }`; `canBook(session, week)` is true when
 * a visitor is offered to sign in to book it. Nothing is booked here.
 */
export async function chooseSession(list, canBook, { weeks = 2, preferred = PREFERRED } = {}) {
  for (let week = 0; week < weeks; week++)
    for (const session of rank(await list(week), preferred))
      if (await canBook(session, week)) return { ...session, week };
  return undefined;
}

/** What a chosen class's dialog must show: its name and its time, so another class opened in its place is noticed. */
export function dialogShows(dialogText, session) {
  const time = /\d{1,2}:\d{2}/.exec(session.text)?.[0];
  const shown = dialogText.replace(/\s+/g, " ");
  return Boolean(session.title && time) && shown.includes(session.title) && shown.includes(time);
}

/**
 * Whether an address has the chosen class open, by its id: the same weekly class on another date has the same name and
 * time, so the dialog's text cannot tell them apart (T3817).
 */
export const opens = (url, id) => new URL(url).searchParams.get("open") === String(id);

const WITH_PICTURE = new Set(["cover", "photo"]);

/**
 * The issues of a home view whose hero was asked for as `expected` (the layout of the trial's own UX file, never
 * its name). `found` is what the page has: the hero's layout, and how many pictures a cover or photo hero shows.
 * A cover or photo hero that is not there, or has no picture to measure, is an issue, which nulls the score.
 */
export function heroIssues(expected, found) {
  if (!WITH_PICTURE.has(expected)) return [];
  if (found.layout !== expected)
    return [`expected ${expected} hero, found ${found.layout ?? "none"}`];
  return found.pictures ? [] : [`${expected} hero without its picture`];
}

/**
 * One case of the run, in the order that keeps a closing server from writing beside generation: the port is claimed
 * (the last case's server has let go of it) before the case's files are written and generated, and the server is
 * stopped whatever the capture does. `steps` are the run's own functions; a test gives its own.
 */
export async function runCase(steps, name) {
  await steps.claim(name);
  await steps.write(name);
  await steps.generate(name);
  const stop = await steps.serve(name);
  try {
    return await steps.capture(name);
  } finally {
    stop();
  }
}
