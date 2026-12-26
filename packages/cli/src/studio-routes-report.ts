import {
  buildFeedback,
  buildReport,
  feedbackFailure,
  reportChoice,
  reportsTaken,
  reportText,
  sendFeedback,
  sendReport,
  setReportChoice,
  specFilesOf,
} from "./report.js";
import { buildSmithReport, sendSmithReport, smithParts } from "./smith-report.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { rememberIdeaIn } from "./studio-routes-ideas.js";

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
      github: reportsTaken() && !process.env.SMITHABLE_REPORT_URL,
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
      ...(reportsTaken() ? {} : { closed: true }),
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
      const sent = await sendFeedback(feedback, via === "mail" ? "mail" : "issue");
      // Smith's ideas rest a while after it: a complaint is not answered with a suggestion.
      try {
        rememberIdeaIn(dir, { did: "feedback" });
      } catch {
        // It was sent, whatever became of this.
      }
      return json({ ok: true, ...sent });
    } catch (error) {
      return json({ ok: false, message: (error as Error).message });
    }
  }
  // Smith's plan, or what he did not manage (honest-plan.md §5): what each part would send, and
  // sending what was ticked. Bound to that answer by its id; asking for it sends nothing.
  if (url.pathname === "/api/smith-report" && (req.method === "GET" || req.method === "POST")) {
    const said = req.method === "POST" ? await body() : {};
    const of = (name: string) => (req.method === "POST" ? said[name] : url.searchParams.get(name));
    const current = ctx.pending[of("scope") === "reference-help" ? "referenceHelp" : "standard"];
    const parts =
      current && current.id === of("id")
        ? smithParts(dir, current.request, current.proposal)
        : undefined;
    if (!current || !parts)
      return json({ ok: false, message: "That answer is no longer Smith's latest one." }, 409);
    if (req.method === "GET")
      return json({
        ok: true,
        hosted: Boolean(process.env.SMITHABLE_REPORT_URL),
        ...(reportsTaken() ? {} : { closed: true }),
        ...parts,
      });
    const { about, comment, asked, plan, error, specFiles, via, shown } = said as {
      [key: string]: unknown;
      shown?: { specFiles?: unknown };
    };
    if (about !== "broken" && about !== "missing")
      return json({ ok: false, message: "Say whether something is broken or missing." }, 400);
    if (specFiles === true && JSON.stringify(parts.specFiles) !== JSON.stringify(shown?.specFiles))
      return json(
        { ok: false, message: "Something changed while this was open: close it and look again." },
        409,
      );
    const report = buildSmithReport(parts, {
      about,
      comment: typeof comment === "string" ? comment : "",
      asked: asked === true,
      plan: plan === true,
      error: error === true,
      specFiles: specFiles === true,
    });
    try {
      return json({
        ok: true,
        ...(await sendSmithReport(report, via === "mail" ? "mail" : "issue")),
      });
    } catch (e) {
      return json({ ok: false, message: (e as Error).message });
    }
  }
  return false;
}
