// What a failed step's picture cannot say, read from the page and from Studio, for the run's log.

/** Each read ends within this: a stalled server must not hold the walk. */
const DEADLINE = 5000;

/**
 * The folded text of a notice on the page (T4735), and, while the preview is not up ("Starting…"),
 * what its own server answers and the last lines Studio kept of it (T4669). One line each; none
 * when there is nothing to add. Never throws: the step's own failure is what is reported.
 */
export async function failureNotes(page, studio, deadline = DEADLINE) {
  const notes = [];
  // What the page says, or `none` when it fails or does not answer in time.
  const within = (asked, none) => {
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, deadline, none);
    });
    return Promise.race([asked.catch(() => none), late]).finally(() => clearTimeout(timer));
  };
  const folded = await within(
    page
      .locator("details", { has: page.locator("summary", { hasText: "Technical details" }) })
      .locator("pre")
      .allTextContents(),
    [],
  );
  for (const text of folded) notes.push(`Technical details: ${text.trim()}`);
  const starting = await within(
    page.getByText(/^(Starting…|The preview is not answering\.)$/).count(),
    0,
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
