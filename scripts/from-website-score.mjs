// The daily run's score of an app made from a website (docs/design/from-website-looks.md §4), from
// the sheet its build kept outside the project. With an operation after `--`, the app (never the
// site) is measured, the operation applied and the app measured again; it is undone when it left a
// check worse than on the site that was not before, or could not be measured. See
// docs/development.md.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { MARKS, marks, marksFile, sentence } from "../packages/cli/dist/look-rules.js";
import { afterOperation, scoreLines } from "../packages/cli/dist/look-score.js";
import { lookSheetPath, measureAppAgain, writeSheet } from "../packages/cli/dist/look-sheet.js";
import { op } from "../packages/cli/dist/op.js";
import { changeTree } from "../packages/cli/dist/tree-files.js";
import { undoableChanges } from "../packages/cli/dist/undo.js";
import { cli } from "./dev-app.mjs";
import { walkGuard } from "./walk-guard.mjs";

const USAGE =
  "Usage: node scripts/from-website-score.mjs <app> [--from <the app it was copied from>] [--again | -- <operation> <arguments…>]";
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const words = process.argv.slice(2);
const cut = words.indexOf("--");
const operation = cut < 0 ? [] : words.slice(cut + 1);
const own = cut < 0 ? words : words.slice(0, cut);
const again = own.includes("--again");
const from = own.includes("--from") ? own[own.indexOf("--from") + 1] : undefined;
const [app, ...rest] = own.filter(
  (word, at) => word !== "--again" && word !== "--from" && own[at - 1] !== "--from",
);
if (
  !app ||
  rest.length ||
  app.startsWith("-") ||
  (cut >= 0 && !operation.length) ||
  (again && operation.length) ||
  (own.includes("--from") && !from)
)
  fail(USAGE);
const dir = resolve(app);

// A copy's own sheet once it has one; before that, the one of the app it was copied from.
const kept = [dir, ...(from ? [resolve(from)] : [])].map(lookSheetPath).find(existsSync);
if (!kept)
  fail(
    `No sheet for ${dir}: it was not made by new --from here. For a copy, say --from <the app>.`,
  );
const sheet = JSON.parse(readFileSync(kept, "utf8"));
const list = join(dir, MARKS);
const print = (of) =>
  console.log(scoreLines(of, existsSync(list) ? readFileSync(list, "utf8") : undefined).join("\n"));

if (!again && !operation.length) {
  if (sheet.notMeasured) fail(`The look was not measured (${sheet.notMeasured}).`);
  print(sheet);
  process.exit(0);
}

const smithable = (...args) => {
  const { status } = spawnSync("node", [cli, ...args, "--dir", dir, "--yes"], { stdio: "inherit" });
  return status === 0;
};
// It opens a browser: not beside another heavy job.
walkGuard();
const measure = (sheet) =>
  measureAppAgain(dir, { out: () => {}, err: (s) => process.stderr.write(s) }, sheet).catch(
    (error) => ({ notMeasured: error.message }),
  );
const newest = () => undoableChanges(dir)[0]?.sha;

let before = sheet;
let change;
if (operation.length) {
  // Measured now, not read from the sheet: what was changed since it is not this operation's doing.
  const last = newest();
  before = await measure(sheet);
  if (before.notMeasured)
    fail(`The app was not measured (${before.notMeasured}); the operation was not applied.`);
  // Both are asked while the project is locked, so the change is this operation's own.
  let moved;
  const code = await op(
    dir,
    { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) },
    operation[0],
    operation.slice(1),
    {
      yes: true,
      projectCheck: () => {
        // The first time: a refresh of the app's runtime is a change of the operation's own.
        moved ??= newest() !== last;
        return !moved;
      },
      onResult: ({ ok }) => {
        if (ok && newest() !== last) change = newest();
      },
    },
  );
  if (moved) fail("Another change came while the app was measured; the operation was not applied.");
  if (!change)
    fail(
      code ? "The operation was refused." : "The operation changed nothing; nothing to measure.",
    );
}
/** This operation and no other, also when a change came after it. */
const takeBack = (why) => {
  if (!smithable("undo", "--change", change)) fail(`${why}\nIt could not be undone.`);
};
// Against the measurement before it, which knows the pages the app had then.
const now = await measure(before);
const other = change && newest() !== change && "another change came while it was measured";
if (now.notMeasured || other) {
  const why = `The app was not measured (${now.notMeasured ?? other}).`;
  if (change) takeBack(why);
  fail(change ? `${why} The operation was undone.` : why);
}
const { verdict, regressed } = afterOperation(marks(before), marks(now));
const worse = regressed.map((check) => `  ${sentence(check)}`).join("\n");
if (verdict === "undo" && change) {
  const why = `${operation.join(" ")} made these worse than on the site:\n${worse}`;
  takeBack(why);
  console.log(`Undone, and a gap: ${why}`);
  process.exit(0);
}
// The change stays: its sheet is the one kept, and the owner's list follows.
writeSheet(dir, now);
// A new file: a link left at its name is replaced, never followed.
changeTree([
  { path: list, data: null },
  { path: list, data: marksFile(now), fresh: true },
]);
print(now);
console.log(
  {
    undo: `Worse than on the site since the last measure; take back the change that did it:\n${worse}`,
    "go on": "Better than before: try the next operation.",
    stop: "No check is better than before: stop here.",
  }[verdict],
);
