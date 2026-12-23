// The changelog's new entries, one file each in docs/changes/, so two pull requests never edit the
// same lines (.github/CONTRIBUTING.md, Changelog).
//   node scripts/changelog.mjs --check   what `pnpm lint` asks: the files' form
//   node scripts/changelog.mjs           at a release: puts them under Unreleased and removes them
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const DIR = "docs/changes";
/** The parts of a release's section, in the order they stand; an entry under none goes on top. */
export const PARTS = ["Breaking", "Fixes", "The spec", "The engine", "The app's API"];

/** One file's entries, each with its part ("" for none), and what is wrong with the file. */
export function parse(text) {
  const entries = [];
  const errors = [];
  let part = "";
  let open;
  let empty;
  for (const [i, line] of text.replace(/\r\n/g, "\n").split("\n").entries()) {
    if (!line.trim()) open = undefined;
    else if (line.startsWith("### ")) {
      if (empty) errors.push(`no entry under "### ${empty}"`);
      part = line.slice(4).trim();
      empty = part;
      open = undefined;
      if (!PARTS.includes(part))
        errors.push(`line ${i + 1}: the parts are ${PARTS.map((p) => `"### ${p}"`).join(", ")}`);
    } else if (/^- \S/.test(line)) {
      open = { part, text: line.trimEnd() };
      entries.push(open);
      empty = undefined;
    } else if (open && /^ {2,}\S/.test(line)) open.text += `\n${line.trimEnd()}`;
    else errors.push(`line ${i + 1}: write an entry as "- …" from the line's start`);
  }
  if (empty) errors.push(`no entry under "### ${empty}"`);
  if (!entries.length && !errors.length) errors.push("it holds no entry");
  return { entries, errors };
}

/** The entry files, the highest number first (newest on top), with what is wrong with them. */
export function entryFiles(root) {
  const dir = join(root, DIR);
  const names = existsSync(dir) ? readdirSync(dir) : [];
  const files = [];
  const errors = [];
  for (const name of names.sort((a, b) => b.localeCompare(a, "en", { numeric: true }))) {
    if (name === "README.md") continue;
    if (!name.endsWith(".md")) {
      errors.push(`${DIR}/${name}: an entry's file ends in .md`);
      continue;
    }
    const parsed = parse(readFileSync(join(dir, name), "utf8"));
    errors.push(...parsed.errors.map((error) => `${DIR}/${name}: ${error}`));
    files.push({ name, entries: parsed.entries });
  }
  return { files, errors };
}

/**
 * The whole entries that stand under one part ("" for the top), each with every line of its own: an
 * indented line after a blank one is still the same entry.
 */
function standing(lines, part) {
  const found = [];
  let under = "";
  let entry;
  let blanks = [];
  for (const line of lines) {
    if (!line.trim()) blanks.push("");
    else if (entry !== undefined && /^\s/.test(line)) {
      found[entry] += `\n${[...blanks, line.trimEnd()].join("\n")}`;
      blanks = [];
    } else {
      blanks = [];
      entry = undefined;
      if (line.startsWith("### ")) under = line.slice(4).trim();
      else if (under === part && line.startsWith("- ")) entry = found.push(line.trimEnd()) - 1;
    }
  }
  return new Set(found);
}

/** Puts entries of one part in a section's lines; one already in that part is not put in again. */
function place(lines, part, entries) {
  const there = standing(lines, part);
  const added = entries.filter((entry) => !there.has(entry));
  if (!added.length) return 0;
  let at = 0;
  const heading = part && lines.indexOf(`### ${part}`);
  if (part && heading < 0) {
    const later = PARTS.slice(PARTS.indexOf(part) + 1).map((p) => `### ${p}`);
    const next = lines.findIndex((line) => later.includes(line));
    at = next < 0 ? lines.length : next;
    while (at > 0 && !lines[at - 1].trim()) at--;
    lines.splice(at, 0, "", `### ${part}`);
    at += 2;
  } else if (part) at = heading + 1;
  // After the blank line under the heading; a list that is there goes on without one.
  if (lines[at] !== "") lines.splice(at, 0, "");
  at++;
  const more = lines[at]?.startsWith("- ");
  lines.splice(at, 0, ...added, ...(more ? [] : [""]));
  return added.length;
}

/** The changelog with the entries under Unreleased; everything else stays byte for byte. */
export function gathered(changelog, entries) {
  let text = changelog;
  if (!/^## Unreleased$/m.test(text)) {
    const first = text.search(/^## /m);
    const at = first < 0 ? text.length : first;
    text = `${text.slice(0, at)}## Unreleased\n\n${text.slice(at)}`;
  }
  const start = /^## Unreleased$/m.exec(text).index + "## Unreleased".length + 1;
  const next = text.slice(start).search(/^## /m);
  const end = next < 0 ? text.length : start + next;
  // The section's lines without the blank ones at its end, which are put back.
  const section = text.slice(start, end);
  const body = section.replace(/\n+$/, "");
  const lines = body.split("\n");
  let added = 0;
  for (const part of ["", ...PARTS]) {
    const mine = entries.filter((entry) => entry.part === part).map((entry) => entry.text);
    added += place(lines, part, mine);
  }
  if (!added) return { text: changelog, added };
  while (lines.at(-1) === "") lines.pop();
  const tail = next < 0 ? "\n" : "\n\n";
  return { text: `${text.slice(0, start)}${lines.join("\n")}${tail}${text.slice(end)}`, added };
}

/** The release's step: CHANGELOG.md first, then the files go, so a run cut off can be run again. */
export function gather(root) {
  const { files, errors } = entryFiles(root);
  if (errors.length) throw new Error(errors.join("\n"));
  const path = join(root, "CHANGELOG.md");
  const { text, added } = gathered(
    readFileSync(path, "utf8"),
    files.flatMap((file) => file.entries),
  );
  writeFileSync(`${path}.next`, text);
  renameSync(`${path}.next`, path);
  for (const file of files) unlinkSync(join(root, DIR, file.name));
  return { added, files: files.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const flag = process.argv[2];
  try {
    if (flag === "--check") {
      const { errors } = entryFiles(root);
      if (errors.length) throw new Error(errors.join("\n"));
    } else if (flag === undefined) {
      const { added, files } = gather(root);
      console.log(`CHANGELOG.md: ${added} entries from ${files} files in ${DIR}/.`);
    } else throw new Error("Usage: node scripts/changelog.mjs [--check]");
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
