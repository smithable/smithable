// The kit's size numbers when a merge of main clashes in them (T5778), for scripts/merge-green.sh, after the build:
//   node scripts/kit-size-merge.mjs <kit-size.test.ts> <the test before both> <the branch's> <main's>   (git's objects)
// Each number that one side alone changed is that side's. One that both changed, or that the merged file has outgrown,
// is the merged file's own count of lines, taken from the embedded templates as the test does. Comments follow their
// own three-way merge. Everything outside the table is merged as git does it. On a conflict or bad row, leave the file alone.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const BLOCK = /^const LINES: Record<string, number> = \{\n([\s\S]*?)^\};\n/m;
const ROW = /^ {2}"([^"]+)": (\d+),(.*)$/;
const COMMENT = /^(?:[ \t]*\/\*(?:(?!\*\/).)*\*\/)*[ \t]*(?:\/\/.*)?$/;

/** The numbers and comments of one side, by the kit's file. */
function readTable(text) {
  const block = BLOCK.exec(text)?.[1];
  if (block === undefined) throw new Error("the numbers were not found");
  const numbers = new Map();
  const comments = new Map();
  for (const line of block.split("\n").filter(Boolean)) {
    const [, part, most, suffix] = ROW.exec(line) ?? [];
    const limit = Number(most);
    if (!part || !Number.isSafeInteger(limit) || !COMMENT.test(suffix))
      throw new Error(`a line that is no number: ${line.trim()}`);
    if (numbers.has(part)) throw new Error(`more than one number for ${part}`);
    numbers.set(part, limit);
    comments.set(part, suffix.trim() ? suffix : "");
  }
  return { numbers, comments };
}

/** Missing rows have no comment edit. An existing row can explicitly clear its comment. */
function mergedComment([base, own, main], part) {
  const was = base.get(part) ?? "";
  const mine = own.get(part) ?? was;
  const theirs = main.get(part) ?? was;
  if (mine === was) return theirs;
  if (theirs === was || mine === theirs) return mine;
  throw new Error(`conflicting comments on ${part}`);
}

/** The merged numbers, in main's order. `lines` counts a merged file's lines, undefined where there is none. */
export function mergedNumbers([base, own, main], lines) {
  const merged = new Map();
  const add = (part) => {
    const [was, mine, theirs] = [base, own, main].map((side) => side.get(part));
    const now = lines(part);
    // Taken out of the kit by either side.
    if (now === undefined) return;
    const both = mine !== was && theirs !== was;
    merged.set(part, both ? now : Math.max((mine === was ? theirs : mine) ?? 0, now));
  };
  const parts = [...main.keys()];
  // One the branch alone has stands after the one it follows there.
  let before = -1;
  for (const part of own.keys()) {
    const at = parts.indexOf(part);
    if (at >= 0) before = at;
    else parts.splice(++before, 0, part);
  }
  for (const part of parts) add(part);
  return merged;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, ...objects] = process.argv.slice(2);
  const dir = mkdtempSync(join(tmpdir(), "kit-size-"));
  try {
    if (!file || objects.length !== 3) throw new Error("expected a file and three git objects");
    const sides = objects.map((object) =>
      execFileSync("git", ["cat-file", "blob", object], { encoding: "utf8" }),
    );
    const tables = sides.map(readTable);
    const embedded = pathToFileURL(resolve(dirname(file), "templates.gen.ts")).href;
    const { TEMPLATES } = await import(embedded);
    const comments = tables.map((table) => table.comments);
    const merged = mergedNumbers(
      tables.map((table) => table.numbers),
      (part) => {
        const source = TEMPLATES[`src/kit/${part}`];
        return source === undefined ? undefined : source.split("\n").length - 1;
      },
    );
    const block = `const LINES: Record<string, number> = {\n${[...merged]
      .map(([part, most]) => `  "${part}": ${most},${mergedComment(comments, part)}\n`)
      .join("")}};\n`;
    const [base, own, main] = sides.map((text, i) => {
      const path = join(dir, String(i));
      writeFileSync(
        path,
        text.replace(BLOCK, () => block),
      );
      return path;
    });
    // Its exit status is the number of clashes, so one throws.
    const text = execFileSync("git", ["merge-file", "-p", own, base, main], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    writeFileSync(file, text);
  } catch (error) {
    console.log(`the kit's size numbers: ${String(error.message).split("\n")[0]}`);
    process.exitCode = 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
