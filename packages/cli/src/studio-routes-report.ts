import {
  buildFeedback,
  buildReport,
  feedbackFailure,
  reportChoice,
  reportText,
  sendFeedback,
  sendReport,
  setReportChoice,
  specFilesOf,
} from "./report.js";
import type { Exchange, StudioContext } from "./studio-context.js";

/** A failure's report and the person's feedback: shown, then sent. True when one answered. */
export async function reportRoutes(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir, logs } = ctx;
  // The report of the last failure, exactly as it would be sent, and the person's choice.
  if (req.method === "GET" && url.pathname === "/api/report") {
    const built = buildReport(dir, logs);
    return json({
      text: built ? reportText(built) : undefined,
      choice: reportChoice() ?? "ask",
    });
  }
  if (req.method === "POST" && url.pathname === "/api/report") {
    const { send: sending, choice, shown } = await body();
    if (choice === "never" || choice === "ask") setReportChoice(choice);
    if (sending !== true) return json({ ok: true });
    if (typeof shown !== "string" || !shown)
      return json({ ok: false, message: "Open the report and review it before sending." }, 400);
    const built = buildReport(dir, logs);
    if (!built || reportText(built) !== shown)
      return json({ ok: false, message: "The report changed. Close it and look again." }, 409);
    try {
      return json({ ok: true, ...(await sendReport(built)) });
    } catch (error) {
      return json({ ok: false, message: (error as Error).message });
    }
  }
  // Feedback (A 242): what each thing the person may add would send, in full, and sending it.
  if (req.method === "GET" && url.pathname === "/api/feedback") {
    const failure = feedbackFailure(dir, logs);
    return json({
      hosted: Boolean(process.env.SMITHABLE_REPORT_URL),
      specFiles: specFilesOf(dir),
      ...(failure ? { failure: reportText(failure) } : {}),
    });
  }
  if (req.method === "POST" && url.pathname === "/api/feedback") {
    const { comment, changes, specFiles, failure, via, shown } = (await body()) as {
      comment?: unknown;
      changes?: unknown;
      specFiles?: unknown;
      failure?: unknown;
      via?: unknown;
      shown?: { specFiles?: unknown; failure?: unknown };
    };
    if (typeof comment !== "string" || !comment.trim())
      return json({ ok: false, message: "Say what you think first." }, 400);
    // What leaves is what the panel showed: a file or failure that changed since is not sent.
    const now = feedbackFailure(dir, logs);
    if (
      (specFiles === true &&
        JSON.stringify(specFilesOf(dir)) !== JSON.stringify(shown?.specFiles)) ||
      (failure === true && (now ? reportText(now) : undefined) !== shown?.failure)
    )
      return json(
        {
          ok: false,
          message: "Something changed while this was open: close it and look again.",
        },
        409,
      );
    const lines = Array.isArray(changes)
      ? changes.filter((c): c is string => typeof c === "string")
      : [];
    const feedback = buildFeedback(
      dir,
      comment.trim(),
      { changes: lines, specFiles: specFiles === true, failure: failure === true },
      logs,
    );
    try {
      return json({
        ok: true,
        ...(await sendFeedback(feedback, via === "mail" ? "mail" : "issue")),
      });
    } catch (error) {
      return json({ ok: false, message: (error as Error).message });
    }
  }
  return false;
}
