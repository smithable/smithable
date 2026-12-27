// Smithable app kit: who may read, create, change and delete records, and open pages.
// Every generated data function checks access here, so the rules live in one place.

import { w } from "./words";

/** The signed-in user, or null for a visitor who has not signed in. */
export interface Viewer {
  id: string;
  name: string;
  email: string;
  role: string;
  /**
   * The address is proven: a code by mail proved it, or the sign-in provider says it is verified.
   * A record whose owner is its address belongs to its proven owner only
   * (docs/design/support-portal-path.md §2).
   */
  proven?: boolean;
  /**
   * The app itself, as a timer runs (docs/design/timed-actions.md §2): no role's grants apply, so
   * every rule allows it. Never made from a request: only the timers' tick makes one.
   */
  system?: true;
}

/** Who may do something: anyone (public), users with one of `roles`, and a record's owner. */
export interface Rule {
  public: boolean;
  roles: readonly string[];
  owner: boolean;
  /** Reading only: the records anyone may read, when not all (e.g. { status: "published" }). */
  where?: Readonly<Record<string, string | boolean | readonly string[]>>;
  /** Only users with one of these roles, whichever way they qualify (a standard action's allow). */
  among?: readonly string[];
  /** Only a person: the action says who runs it (ME() in the spec), so an API key is refused. */
  person?: true;
}

export interface ModelAccess {
  read: Rule;
  create: Rule;
  write: Rule;
  delete: Rule;
}

export class AccessDenied extends Error {
  /** What the server answers with it: 403 for a signed-in person, 401 before signing in. */
  readonly status: number;
  /** `why`: the refusal in words the caller can act on, when there are better ones than "not allowed". */
  constructor(signedIn: boolean, why?: string) {
    super(why ?? (signedIn ? w.notAllowed : w.signInFirst));
    this.name = "AccessDenied";
    this.status = signedIn ? 403 : 401;
  }
}

/**
 * A refusal, also once it has crossed from the server as plain data: by its name where that
 * survives, else by the kit's own words for it (the error page's message, a page's refusal).
 */
export const isRefusal = (error: unknown): boolean =>
  error instanceof AccessDenied ||
  (error instanceof Error &&
    (error.name === "AccessDenied" ||
      error.message === w.notAllowed ||
      error.message === w.signInFirst));

/** Only known messages belong on the error page, even when a server error has a refusal's name. */
export function routeError(error: unknown) {
  if (!isRefusal(error)) return { title: w.errorTitle, hint: w.routeErrorNextStep };
  const message = error instanceof Error ? error.message : "";
  return {
    kind: "denied" as const,
    title: w.notAllowedTitle,
    message:
      message === w.signInFirst || message === w.confirmAddressFirst ? message : w.notAllowed,
  };
}

/** For a page that leaves out what its viewer may not read: a refusal is nothing, any other error stands. */
export const unlessRefused = (error: unknown): undefined => {
  if (!isRefusal(error)) throw error;
};

/** A change the database refused, as a code the form turns into words: "taken:<column>" or "in-use". */
export class Conflict extends Error {}

/**
 * The person a viewer is, for owning records: their user id, or null for an API key, which is a
 * role and not a person (docs/design/integrations.md §2), and for the app itself (a timer).
 */
export function personOf(viewer: Viewer | null): string | null {
  return viewer && !viewer.system && !viewer.id.startsWith("key:") ? viewer.id : null;
}

/**
 * The address a person signed in with, as the app compares addresses (lower-case, trimmed); null
 * for a visitor, a key or a timer, who have none.
 */
export function addressOf(viewer: Viewer | null): string | null {
  return (personOf(viewer) && viewer?.email.trim().toLowerCase()) || null;
}

/**
 * Who owns a record whose owner is its address (docs/design/support-portal-path.md §2): the
 * viewer, when the address is theirs and their sign-in proved it; otherwise no one the viewer can
 * be, so null. An empty address owns nothing.
 */
export function addressOwner(
  address: string | null | undefined,
  viewer: Viewer | null,
): string | null {
  if (!viewer?.proven || !address) return null;
  return address.trim().toLowerCase() === addressOf(viewer) ? viewer.id : null;
}

/** Whether the viewer may do something; `ownerId` is the owner of the record involved, if any. */
export function allows(rule: Rule, viewer: Viewer | null, ownerId?: string | null): boolean {
  // Public only where a condition holds is a question about the record, which this cannot see:
  // that rule lets nobody in here (the scoped queries answer it, readScope).
  if ((rule.public && !rule.where) || viewer?.system) return true;
  if (!viewer) return false;
  if (noPerson(rule, viewer)) return false;
  if (rule.among && !rule.among.includes(viewer.role)) return false;
  if (rule.roles.includes(viewer.role)) return true;
  // Only a person owns records: a key acts for its role, never as an owner.
  const person = personOf(viewer);
  return rule.owner && ownerId != null && person !== null && ownerId === person;
}

/** Whether a person must do it and the viewer, a key, is none (the app itself is let through). */
const noPerson = (rule: Rule, viewer: Viewer | null): boolean =>
  !!rule.person && viewer !== null && !viewer.system && personOf(viewer) === null;

export function check(rule: Rule, viewer: Viewer | null, ownerId?: string | null): void {
  if (!allows(rule, viewer, ownerId))
    throw new AccessDenied(viewer !== null, noPerson(rule, viewer) ? w.needsPerson : undefined);
}

/** Which records the viewer may read: all of them, only their own, or none. */
/**
 * Which records the viewer may read: all of them, their own (and the public ones where the
 * rule limits those), only the public ones, or none.
 */
export function readScope(rule: Rule, viewer: Viewer | null): "all" | "own" | "public" | "none" {
  if (viewer && (viewer.system || rule.roles.includes(viewer.role))) return "all";
  if (rule.public && !rule.where) return "all";
  // Only a person owns records: a key reads by its role, else what is public, else nothing.
  if (personOf(viewer) && rule.owner) return "own";
  return rule.public ? "public" : "none";
}
