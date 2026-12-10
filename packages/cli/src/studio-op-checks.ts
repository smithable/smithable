/** Why /api/op refuses a request before it runs the operation: the status and the words said. */
export interface Refusal {
  status: number;
  output: string;
  /** The Ink wash offer is stale: Studio drops it. */
  clearOffer?: true;
}

/** The request's own words: the operation and the look editor's envelope beside it (OpFlags). */
export interface OpRequest {
  name: unknown;
  args: unknown;
  /** The project the look editor opened. */
  lookProject: unknown;
  expectedRevision: unknown;
  pictureOffer: unknown;
  inkWashOffer: unknown;
}

/** What Studio holds when the request comes in. */
export interface OpState {
  lookProject: string;
  /** The picture style offer the request names, as Studio holds it. */
  offeredPictures?: { project: string; expires: number };
  /** The Ink wash offer it names, as prepared for this project. */
  preparedInkWash?: { revision: string };
  now: number;
}

const NOT_READY = "These pictures are no longer ready. Reopen the offer.";

/**
 * The checks /api/op makes from the request and Studio's state alone, in order: the project the
 * editor opened, an Ink wash offer's request and readiness, a picture style offer, a theme's
 * revision. None when the request may go on.
 */
export function opRefusal(op: OpRequest, at: OpState): Refusal | undefined {
  if (op.lookProject !== undefined && op.lookProject !== at.lookProject)
    return {
      status: 409,
      output: "The project changed. Keep this draft or reopen the current project before Apply.",
    };
  if (op.inkWashOffer !== undefined) {
    const choice = (op.args ?? {}) as Record<string, unknown>;
    if (
      op.name !== "setPictureStyle" ||
      choice.style !== "ink-wash" ||
      choice.recolour !== true ||
      op.pictureOffer !== undefined
    )
      return { status: 400, output: "This request cannot apply an Ink wash offer." };
    if (
      !at.preparedInkWash ||
      op.lookProject !== at.lookProject ||
      op.expectedRevision !== at.preparedInkWash.revision
    )
      return { status: 409, output: NOT_READY };
  }
  const offered = at.offeredPictures;
  if (
    op.pictureOffer !== undefined &&
    (op.name !== "setPictureStyle" ||
      !offered ||
      offered.expires < at.now ||
      offered.project !== at.lookProject ||
      op.lookProject !== at.lookProject ||
      typeof op.expectedRevision !== "string")
  )
    return {
      status: 409,
      output: "These picture choices expired or the app changed. Reopen Look.",
    };
  // A theme Apply from a host carries the revision its draft was opened on, always: without
  // it, the check against the current source could not be made.
  if (op.name === "applyTheme" && typeof op.expectedRevision !== "string")
    return { status: 400, output: "Apply needs the source revision its draft was opened on." };
  return undefined;
}

/**
 * An Ink wash offer once the picture library's version is read (a reason when it could not be):
 * it holds only for the version it was prepared on, in the project still open.
 */
export function inkWashVersionRefusal(
  op: OpRequest,
  lookProject: string,
  prepared: { version: { version: string } },
  version: { version: string } | string,
): Refusal | undefined {
  if (typeof version === "string")
    return { status: 503, output: "The picture library could not be checked. Try again." };
  if (op.lookProject !== lookProject || version.version !== prepared.version.version)
    return { status: 409, output: NOT_READY, clearOffer: true };
  return undefined;
}
