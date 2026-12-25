import { formForVisitors } from "./access.js";
import type { AuthIR } from "./auth.js";
import type { Diagnostic } from "./diagnostics.js";
import { type SpecIR, USER_MODEL } from "./ir.js";
import { humanize } from "./naming.js";
import { patternInfo } from "./patterns.js";

/** The validator's warnings that mean a visitor finds the app broken or too open. */
export const VISITOR_WARNINGS: ReadonlySet<string> = new Set([
  "public-page-closed-records",
  "shortcut-closed",
  "contact-form-closed",
  "public-create-unreached",
  "public-create-unseen",
  "public-personal-data",
  "mine-public",
  "visitors-read-drafts",
]);

/** A page visitors may open that shows records they may not read. */
export interface ClosedRecords {
  page: string;
  models: string[];
}

/** The validator's `public-page-closed-records`, as names: what a question about it needs. */
export function closedRecords(ir: SpecIR, auth: AuthIR): ClosedRecords[] {
  return auth.public.pages.flatMap((id) => {
    const page = ir.pages.find((p) => p.id === id);
    if (!page || page.mine) return [];
    const models = [...new Set(patternInfo(page).reads())].filter(
      (m) => m !== USER_MODEL && !auth.public.read.includes(m),
    );
    return models.length ? [{ page: id, models }] : [];
  });
}

/** The same without the records a page only takes in from visitors: it is their form, and shows no list. */
export function missedRecords(ir: SpecIR, auth: AuthIR): ClosedRecords[] {
  return closedRecords(ir, auth).flatMap(({ page, models }) => {
    const at = ir.pages.find((p) => p.id === page);
    const own = at && formForVisitors(at, auth) && "model" in at.pattern && at.pattern.model;
    const missed = models.filter((m) => m !== own);
    return missed.length ? [{ page, models: missed }] : [];
  });
}

/** "Project", "Project and Task", "Project, Task and Note". */
export const namesOf = (names: string[], and = "and") =>
  names.length < 2 ? names.join() : `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}`;

/**
 * What the validator warns about visitors, for a person who does not read the spec: before Apply,
 * after it and before Publish (T4654). Its own words up to the remedy, which names the file's keys.
 */
export function visitorWarnings(
  ir: SpecIR,
  auth: AuthIR,
  diagnostics: readonly Diagnostic[],
): { code: string; says: string }[] {
  return [
    ...missedRecords(ir, auth).map(({ page, models }) => ({
      code: "public-page-closed-records",
      says: `Visitors can open the ${humanize(page).toLowerCase()} page, but may not read ${namesOf(models, "or")} records, so they find none there.`,
    })),
    ...diagnostics
      .filter(
        (d) =>
          d.severity === "warning" &&
          d.code !== "public-page-closed-records" &&
          VISITOR_WARNINGS.has(d.code),
      )
      .map((d) => ({ code: d.code, says: `${d.message.split(": ")[0]?.replace(/\.$/, "")}.` })),
  ];
}
