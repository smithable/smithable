// The daily run's score of an app made from a website (docs/design/from-website-looks.md §4), from
// the sheet its build kept outside the project. With an operation after `--`, the operation is
// applied, the app (never the site) is measured again, and it is undone when it left a check worse
// than on the site that was not before. See docs/development.md.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { MARKS, marks, marksFile, sentence } from "../packages/cli/dist/look-rules.js";
import { afterOperation, scoreLines } from "../packages/cli/dist/look-score.js";
import { lookSheetPath, measureAppAgain, writeSheet } from "../packages/cli/dist/look-sheet.js";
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
const newest = () => undoableChanges(dir)[0]?.sha;
const last = newest();
if (operation.length) {
  if (!smithable("op", ...operation)) fail("The operation was refused; nothing to measure.");
  if (newest() === last) fail("The operation changed nothing; nothing to measure.");
}
const now = await measureAppAgain(
  dir,
  { out: () => {}, err: (s) => process.stderr.write(s) },
  sheet,
).catch((error) => ({ notMeasured: error.message }));
if (now.notMeasured)
  fail(
    `The app was not measured (${now.notMeasured}).${operation.length ? " The operation is still applied: smithable undo takes it back." : ""}`,
  );
const { verdict, regressed } = afterOperation(marks(sheet), marks(now));
const worse = regressed.map((check) => `  ${sentence(check)}`).join("\n");
if (verdict === "undo" && operation.length) {
  if (!smithable("undo"))
    fail(`It made these worse than on the site, and could not be undone:\n${worse}`);
  console.log(
    `Undone, and a gap: ${operation.join(" ")} made these worse than on the site:\n${worse}`,
  );
  process.exit(0);
}
// The change stays: its sheet is what the next one is compared with, and the owner's list follows.
writeSheet(dir, now);
mkdirSync(dirname(list), { recursive: true });
writeFileSync(list, marksFile(now));
print(now);
console.log(
  {
    undo: `Worse than on the site since the last measure; take back the change that did it:\n${worse}`,
    "go on": "Better than before: try the next operation.",
    stop: "No check is better than before: stop here.",
  }[verdict],
);
