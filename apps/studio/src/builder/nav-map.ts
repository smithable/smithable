// The navigation view's content (A 127, docs/design/app-map.md): the app's menus and pages, and
// for one role (or a visitor) whether each page may be opened and its records read. Read from the
// IR and core's explainAccess only, the same rules the app enforces.
import { type AuthIR, explainAccess, pageModel, type SpecIR } from "@smithable/core";
import { shownName } from "../code-jump";

export type Verdict = "allowed" | "denied" | "conditional";

export interface NavPage {
  id: string;
  /** Its name as it is shown; the id is the files' own. */
  title: string;
  /** Which of the menus lists it, by its place; none for a page reached only by a link. */
  menu?: number;
  /** Whether the role may open it; without sign-in everyone may. */
  open: Verdict;
  /** The kind of record it shows, and whether the role may read those records. */
  model?: string;
  read?: Verdict;
}

export function navOf(
  ir: SpecIR,
  auth: AuthIR | undefined,
  as: string | undefined,
  codeMode: boolean,
): { menus: string[]; pages: NavPage[] } {
  const signIn = Boolean(auth && auth.signIn !== "none");
  const name = shownName(codeMode);
  const menuOf = new Map<string, number>();
  for (const [i, menu] of ir.navigation.entries())
    for (const page of menu.pages) if (!menuOf.has(page)) menuOf.set(page, i);
  const verdict = (ask: () => { verdict: Verdict }): Verdict =>
    signIn && auth ? ask().verdict : "allowed";
  return {
    menus: ir.navigation.map((m) => name(m.name)),
    pages: ir.pages.map((page) => {
      const model = pageModel(page);
      return {
        id: page.id,
        title: name(page.id),
        ...(menuOf.has(page.id) ? { menu: menuOf.get(page.id) } : {}),
        open: verdict(() =>
          explainAccess(ir, auth as AuthIR, { as }, { kind: "page", page: page.id }, "open"),
        ),
        ...(model
          ? {
              model: name(model),
              read: verdict(() =>
                explainAccess(ir, auth as AuthIR, { as }, { kind: "model", model }, "read"),
              ),
            }
          : {}),
      };
    }),
  };
}
