import { gitRead } from "./git.js";
import { undoableChanges } from "./undo.js";

/** What a person can ask to have back: the spec and its companions, never the generated code. */
const SPEC = ["smithable.yml", "smithable.auth.yml", "smithable.ux.yml", "smithable.content.yml"];
const CHANGES = 4;
const LINES = 10;
const WIDTH = 160;

/**
 * The app's newest changes that still stand, each with the spec lines it took away and put in, for
 * a request that wants something back as it was (T7333): "the four levels we had" are in no file
 * any more. Empty for an app nothing was changed in. Nothing here refuses a request: a history
 * that cannot be read is left out.
 */
export function lastChanges(dir: string): string {
  let changes: ReturnType<typeof undoableChanges>;
  try {
    changes = undoableChanges(dir).slice(0, CHANGES);
  } catch {
    return "";
  }
  const told = changes.flatMap(({ sha, subject }) => {
    const shown = gitRead(dir, ["show", "--format=", "--no-color", "-U0", sha, "--", ...SPEC]);
    const lines = shown.ok
      ? shown.out
          .split("\n")
          .filter((line) => /^[-+](?![-+]{2} )\s*\S/.test(line))
          .map((line) => line.replace(/^([-+])\s*/, "$1 ").slice(0, WIDTH))
      : [];
    if (!lines.length) return [];
    const cut = lines.length > LINES ? [`(${lines.length - LINES} more lines)`] : [];
    return [`${subject.slice(0, WIDTH)}\n${[...lines.slice(0, LINES), ...cut].join("\n")}`];
  });
  return told.length
    ? `The app's last changes, newest first, with the lines each took away (-) and put in (+). Read them only when the person wants something back as it was: then propose the operations that give the old values again. Studio's Undo takes the newest change back whole:\n\n${told.join("\n\n")}`
    : "";
}
