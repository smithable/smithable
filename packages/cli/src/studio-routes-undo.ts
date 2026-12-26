import { during } from "./change-timing.js";
import type { Outcome } from "./op.js";
import { goBack } from "./op-recovery.js";
import { redo } from "./redo.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { type StudioUndoWords, type UndoPreview, undo, undoChange, undoLatest } from "./undo.js";

function showUndo(
  result: { ok: boolean; output: string },
  words: StudioUndoWords,
  preview = false,
) {
  const warning = words.warning;
  return {
    ...result,
    output:
      words.output ??
      (warning ? `The change was undone. ${warning}` : undefined) ??
      (preview ? words.preview : undefined) ??
      result.output,
    ...(warning ? { undoWarning: warning } : {}),
  };
}

/** Redo (POST /api/redo): the change undone last, made again. True when it answered. */
export async function redoRoute(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir, installed, timeChange, capture, restored, mediaSource } = ctx;
  // The answer to the question about an interrupted change: it goes back, and the page sends its own
  // change again.
  if (req.method === "POST" && url.pathname === "/api/recover") {
    const packages = installed();
    const timing = timeChange("undo");
    const outcome: Outcome = {};
    const { digest } = await body();
    const result = await during(timing, () =>
      capture((io) => goBack(dir, io, String(digest), outcome)),
    );
    if (result.ok) restored(packages, timing);
    return json({ ...result, ...outcome });
  }
  if (req.method === "POST" && url.pathname === "/api/redo") {
    // As an operation: the app regenerates and the preview follows.
    const packages = installed();
    const timing = timeChange("redo");
    const outcome: Outcome = {};
    const { confirmationDigest } = await body();
    let confirmation: { digest: string; impact: string } | undefined;
    const result = await during(timing, () =>
      capture((io) =>
        redo(dir, io, {
          outcome,
          cutOffApart: true,
          confirmation: {
            project: ctx.lookProject,
            digest: typeof confirmationDigest === "string" ? confirmationDigest : undefined,
            mediaChoice: true,
            offer: (digest, impact) => {
              confirmation = { digest, impact };
            },
          },
          ...(mediaSource ? { media: mediaSource } : {}),
        }),
      ),
    );
    if (result.ok) restored(packages, timing);
    return json({ ...result, ...outcome, ...(confirmation ? { confirmation } : {}) });
  }
  return false;
}

/** Undo (POST /api/undo): Look's own, the newest change, or one by id. True when it answered. */
export async function undoRoute(ctx: StudioContext, x: Exchange): Promise<boolean> {
  const { req, url, json, body } = x;
  const { dir, installed, timeChange, undoing, capture, restored, undoResult, changed } = ctx;
  if (req.method === "POST" && url.pathname === "/api/undo") {
    const {
      change,
      check,
      confirm,
      undoConfirmation,
      newest,
      expectedChange,
      expectedRevision,
      keepNewerLook,
      lookProject: expectedProject,
    } = await body();
    if (expectedChange !== undefined || expectedRevision !== undefined) {
      if (
        typeof expectedChange !== "string" ||
        !/^[a-f0-9]{40}$/.test(expectedChange) ||
        typeof expectedRevision !== "string" ||
        !/^[a-f0-9]{64}$/.test(expectedRevision) ||
        expectedProject !== ctx.lookProject
      )
        return json(
          { ok: false, output: "The look picker no longer matches this app. Reopen Look." },
          409,
        );
      const packages = installed();
      let revision: string | undefined;
      let lost: UndoPreview | undefined;
      const outcome: Outcome = {};
      const studio: StudioUndoWords = {};
      const timing = timeChange("undo");
      const result = await undoing(timing, () =>
        capture((io) => {
          if (keepNewerLook === true)
            return undoChange(dir, io, expectedChange, {
              outcome,
              studio,
              cutOffApart: true,
              lookRevision: {
                expected: expectedRevision,
                onResult: (value) => {
                  revision = value;
                },
              },
            });
          return undo(
            dir,
            io,
            {
              change: expectedChange,
              revision: expectedRevision,
              onResult: (value) => {
                revision = value;
              },
            },
            // Records added or edited since would be lost: Look does not drop them unasked,
            // it says so and leaves the choice to Changes, where it can be confirmed (T2846).
            {
              outcome,
              studio,
              cutOffApart: true,
              requirePreview: true,
              onPreview: (value: UndoPreview) => {
                lost = value;
              },
            },
          );
        }),
      );
      if (result.ok)
        undoResult(
          keepNewerLook === true
            ? changed({ description: result.output }, timing)
            : restored(packages, timing),
        );
      if (!result.ok && lost)
        return json({
          ok: false,
          output: `${lost.warning} Look left its changes in place: undo them from Changes to confirm.`,
        });
      return json({
        ...showUndo(result, studio),
        revision,
        ...(outcome.cutOff ? { cutOff: outcome.cutOff } : {}),
      });
    }
    if (newest !== undefined && (typeof newest !== "string" || !/^[a-f0-9]{40}$/.test(newest)))
      return json({ ok: false, output: "That is not a change's id." }, 400);
    const packages = installed();
    let undoPreview: UndoPreview | undefined;
    let restoredSnapshot = false;
    const outcome: Outcome = {};
    const studio: StudioUndoWords = {};
    const flags = {
      check: check === true,
      outcome,
      studio,
      cutOffApart: true,
      requirePreview: true,
      ...(typeof undoConfirmation === "string" ? { confirmation: undoConfirmation } : {}),
      onPreview: (value: UndoPreview) => {
        undoPreview = value;
      },
      onRestored: () => {
        restoredSnapshot = true;
      },
    };
    // One change by id can also be undone forward, with the ordinary change confirmation.
    const timing = timeChange("undo");
    const result = await undoing(timing, () =>
      capture((io) =>
        typeof change === "string"
          ? undoChange(dir, io, change, {
              ...flags,
              yes: confirm === true && !undoConfirmation,
            })
          : undoLatest(dir, io, { ...flags, ...(newest ? { newest } : {}) }),
      ),
    );
    if (result.ok && !check)
      undoResult(
        restoredSnapshot || typeof change !== "string"
          ? restored(packages, timing)
          : changed({ description: result.output }, timing),
      );
    return json({
      ...showUndo(result, studio, check === true || outcome.needsConfirm === true),
      ...outcome,
      needsConfirm: outcome.needsConfirm === true,
      undoPreview,
    });
  }
  return false;
}
