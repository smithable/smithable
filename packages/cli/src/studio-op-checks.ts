import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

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

/** The first check: an Apply for the project the editor opened, when it names one. */
export function projectRefusal(op: OpRequest, lookProject: string): Refusal | undefined {
  if (op.lookProject !== undefined && op.lookProject !== lookProject)
    return {
      status: 409,
      output: "The project changed. Keep this draft or reopen the current project before Apply.",
    };
  return undefined;
}

/** The header a setup change carries, and what it holds: derived from Studio's token. */
export const SETUP_TOKEN_HEADER = "x-smithable-setup-token";
export const setupTokenFor = (studioToken: string): string =>
  createHmac("sha256", studioToken).update("smithable-setup").digest("hex");

/**
 * What the hosted service sets up for an app's owner: its administrators, its name and zone, and
 * the footer's line about Smithable, which it may only turn on: taking it off is the owner's.
 */
const SETUP_OPS = ["setAdmins", "setApp", "setBuiltWith"];

/**
 * A change that sets the project up for its owner (OpFlags.setup) stays out of the owner's history,
 * so only the hosted service may ask for one. Studio's token alone does not show that: the proxy
 * adds it to what a person's browser sends too. The proof is derived from the token, which no
 * browser sees, so a person cannot send it through the proxy either. The request names the change
 * inside `setup` and holds nothing beside it but `confirm`: a Studio too old to know the word would
 * make a change named outside it as the owner's own.
 */
export function setupRefusal(
  asks: Record<string, unknown>,
  headers: IncomingHttpHeaders,
  token: string | undefined,
): Refusal | undefined {
  const given = headers[SETUP_TOKEN_HEADER];
  const digest = (text: string) => createHash("sha256").update(text).digest();
  if (
    !token ||
    typeof given !== "string" ||
    !timingSafeEqual(digest(given), digest(setupTokenFor(token)))
  )
    return { status: 403, output: "Only the service that runs Studio can set the project up." };
  const beside = Object.keys(asks).find((key) => key !== "setup" && key !== "confirm");
  if (beside !== undefined)
    return { status: 400, output: `A change that sets the project up takes no "${beside}".` };
  const { name, args } = (asks.setup ?? {}) as { name?: unknown; args?: unknown };
  if (typeof name !== "string" || !SETUP_OPS.includes(name))
    return { status: 400, output: "Only setAdmins, setApp and setBuiltWith set a project up." };
  return name !== "setBuiltWith" || JSON.stringify(args) === '{"value":"on"}'
    ? undefined
    : { status: 400, output: "Setting a project up only turns the footer's line on." };
}

/**
 * The checks /api/op makes from the request and Studio's state alone once a stored file's
 * record is in, in order: an Ink wash offer's request and readiness, a picture style offer, a
 * theme's revision. None when the request may go on.
 */
export function opRefusal(op: OpRequest, at: OpState): Refusal | undefined {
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
  if (
    op.name === "removeLookOverride" &&
    (op.lookProject !== at.lookProject || typeof op.expectedRevision !== "string")
  )
    return { status: 400, output: "Removing a saved look needs the project and revision you saw." };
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
