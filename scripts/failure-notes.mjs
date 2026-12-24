// What a failed step's picture cannot say, read from the page and from Studio, for the run's log.

/** Each read ends within this: a stalled server must not hold the walk. */
const DEADLINE = 5000;

/** What the page says, or `none` when it fails or does not answer in time. */
function within(asked, none, deadline) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, deadline, none);
  });
  return Promise.race([asked.catch(() => none), late]).finally(() => clearTimeout(timer));
}

/** Runs in the page: each alert's words with its folded text, a line for each block, no buttons. */
function alertTexts(alerts) {
  return alerts.map((alert) => {
    const copy = alert.cloneNode(true);
    for (const control of copy.querySelectorAll("button, summary")) control.replaceWith("\n");
    for (const block of copy.querySelectorAll("div, p, pre, li")) block.append("\n");
    return copy.textContent;
  });
}

/**
 * The alerts Studio shows, a refused change among them, whole: a change that stopped says why only
 * in its folded text. None when there is none; never throws.
 */
export async function shownAlerts(page, deadline = DEADLINE) {
  const texts = await within(
    page.locator('[role="alert"]:visible').evaluateAll(alertTexts),
    [],
    deadline,
  );
  return texts.map((text) => text.trim().replace(/\n\s*\n/g, "\n")).filter(Boolean);
}

const oneLine = (text) => text.replace(/\s+/g, " ").trim();

/**
 * A failed step for the run's log. What Studio's alerts say comes first: a step that waited for a
 * change Studio refused fails with what it waited for, which hid a real fault behind twelve lines
 * of a file (T5233). A note that only repeats an alert is left out.
 */
export function failedStep(name, error, { alerts = [], after = [], notes = [] } = {}) {
  // A fetch that failed says only "fetch failed": its cause (the socket's error) is the clue.
  const cause = error.cause ? ` (${error.cause.code ?? error.cause.message ?? error.cause})` : "";
  // Twelve lines: a Playwright timeout says why it waited (hidden, disabled, no such option) only
  // after the first lines of its call log (T2259).
  const message = String(error.message).split("\n").slice(0, 12).join("\n    ");
  const said = alerts.map(oneLine);
  const more = notes.filter((note) => {
    const folded = oneLine(note.replace(/^Technical details: /, ""));
    return !said.some((alert) => alert.includes(folded));
  });
  const indented = (text) => text.split("\n").join("\n      ");
  return [
    `  ✗ ${name}`,
    ...alerts.map((alert) => `    Studio's alert: ${indented(alert)}`),
    `    ${message}${cause}`,
    ...after.map((line) => `    ${line}`),
    ...more.map((note) => `    ${indented(note)}`),
  ].join("\n");
}

/**
 * The folded text of a notice on the page (T4735), and, while the preview is not up ("Starting…"),
 * what its own server answers and the last lines Studio kept of it (T4669). One line each; none
 * when there is nothing to add. Never throws: the step's own failure is what is reported.
 */
export async function failureNotes(page, studio, deadline = DEADLINE) {
  const notes = [];
  const folded = await within(
    page
      .locator("details", { has: page.locator("summary", { hasText: "Technical details" }) })
      .locator("pre")
      .allTextContents(),
    [],
    deadline,
  );
  for (const text of folded) notes.push(`Technical details: ${text.trim()}`);
  const starting = await within(
    page.getByText(/^(Starting…|The preview is not answering\.)$/).count(),
    0,
    deadline,
  );
  if (!starting) return notes;
  const read = async (path) => {
    const since = Date.now();
    try {
      const answer = await fetch(`${studio}${path}`, { signal: AbortSignal.timeout(deadline) });
      return { body: await answer.json(), ms: Date.now() - since };
    } catch (error) {
      return { body: String(error?.message ?? error), ms: Date.now() - since };
    }
  };
  const answers = await read("/api/preview/answers");
  notes.push(
    `The preview is not up; it answers: ${JSON.stringify(answers.body)} (${answers.ms} ms)`,
  );
  const { body: lines } = await read("/api/logs");
  notes.push(`Its last lines: ${[lines].flat().slice(-20).join("\n")}`);
  return notes;
}
