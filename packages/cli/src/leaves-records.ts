// Whether a change left the records alone: neither the database's shape nor a row of it is the
// change's, so nothing in the database goes back with it, and its undo neither puts the copy from
// before it back nor asks about what came in since (docs/design/studio-v3.md §3). Told when the
// change is made and written in its commit, where its undo reads it.
import { isDeepStrictEqual } from "node:util";
import type { AuthIR, SpecIR } from "@smithable/core";
import { trailer } from "./git.js";

/** The line of a commit that says so. A change without it counts as one that did touch the records. */
export const RECORDS_LEFT = "Smithable-Records: untouched\n";
export const leftRecords = (body: string): boolean =>
  trailer(body, "Smithable-Records") === "untouched";

/**
 * What such a change may write. Not src/db/ (the tables and what the app's start does to them),
 * drizzle/, samples/, the project's own code, or a file nobody thought of here.
 */
const SHOWS =
  /^(smithable\.(yml|(auth|ux|kept|content(\.[A-Za-z-]+)?)\.yml)|(themes|drawings|public|tests|\.smithable)\/.+|src\/(?!(db|custom)\/).+|README\.md|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/;

/** The spec without what only shows records or names the app: its pages, its menus, how values are written. */
function aboutRecords({ pages, navigation, siteNavigation, siteButton, app, ...rest }: SpecIR) {
  const { name, description, intent, rules, clock, date, numbers, ...kept } = app;
  return { ...rest, app: kept };
}

/** The sign-in file without what a role or a visitor may do: a person's row holds the role's name. */
const aboutPeople = (auth: AuthIR | undefined) =>
  auth && { ...auth, roles: auth.roles.map(({ name }) => name), public: undefined };

/**
 * Whether a change that wrote these files, ran no migration and wrote no row itself left the records
 * alone. Anything it cannot tell is a no.
 */
export function leavesRecords(
  paths: string[],
  before: { ir: SpecIR | undefined; auth: AuthIR | undefined },
  after: { ir: SpecIR; auth: AuthIR | undefined },
): boolean {
  return (
    before.ir !== undefined &&
    paths.every((path) => SHOWS.test(path)) &&
    isDeepStrictEqual(aboutRecords(before.ir), aboutRecords(after.ir)) &&
    isDeepStrictEqual(aboutPeople(before.auth), aboutPeople(after.auth))
  );
}
