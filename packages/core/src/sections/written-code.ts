// The code a person or a model wrote for an action or a query, as its operations see it: by path
// only, since what is in the files is the host's (docs/spec/v0.1.md, `actions` and `queries`).

import { kebab } from "../naming.js";
import { type Editors, OperationError } from "../operation.js";
import { plainMissing, taken } from "../plain.js";
import { nearOrNames } from "../suggest.js";
import { type NameKind, nameProblem } from "./names.js";

const FOLDERS = { action: "src/custom/actions", query: "src/custom/queries" } as const;
export type CodeKind = keyof typeof FOLDERS;

const filesOf = (kind: CodeKind, name: string) =>
  ["ts", "test.ts"].map((end) => `${FOLDERS[kind]}/${kebab(name)}.${end}`);

/** What is written of an action's or a query's code: its file and the test beside it. */
export function writtenOf(
  written: readonly string[] | undefined,
  kind: CodeKind,
  name: string,
): string[] {
  return filesOf(kind, name).filter((path) => written?.includes(path));
}

/** Where a file of such code is once its action or query is called `to`. */
export function renamedPath(path: string, to: string): string {
  const end = [".test.ts", ".ts"].find((e) => path.endsWith(e));
  return end ? `${path.slice(0, path.lastIndexOf("/") + 1)}${kebab(to)}${end}` : path;
}

/** Refuses a new name that does not fit, is taken, or would put the code over another file. */
export function checkNewName(
  { written }: Editors,
  kind: CodeKind & NameKind,
  names: readonly string[],
  from: string,
  to: string,
): void {
  if (!names.includes(from))
    throw new OperationError(`There is no ${kind} named "${from}".`, {
      hint: nearOrNames(from, names, kind === "query" ? "queries" : "actions"),
      plain: plainMissing(kind, from, names),
    });
  if (to === from) throw new OperationError(`The ${kind} is already called ${from}.`);
  const problem = nameProblem(kind, to);
  if (problem) throw new OperationError(problem);
  if (names.includes(to)) throw taken(kind, to, `There is a ${kind} named "${to}" already.`);
  // Two names of one file ("mergeABC", "mergeAbc"): its code could not be told from the old one's.
  if (kebab(to) === kebab(from))
    throw new OperationError(
      `"${to}" differs from "${from}" only in its capitals; choose a name that differs in more.`,
    );
  const [there] = writtenOf(written, kind, to);
  if (there) throw new OperationError(`${there} is there already; move or remove that file first.`);
}
