#!/usr/bin/env node
// Which read a pull request needs (T2529). The sensitive list (CLAUDE.md, fast mode) is a file of globs,
// scripts/sensitive-paths.txt on main, one per line, `#` comments; in doubt a path is on it.
// A pull request that changes a listed path is merged only when the head's read file holds
//   - an approve by a reader the families file names `@approver` (never for a pull request it wrote), or
//   - approving reads (approve, none, low) from two model families, both other than the author's. A family with an
//     `@only:<family>` line in the families file is spoken for by the readers named there, and by no other of its models.
// Usage: sensitive-read.mjs <list file> <read file> <commit messages file, a JSON string per line> <families file> [branch]   (changed paths on stdin)
// Exit 0 and one line `ok` on stdout: fine (or nothing listed is changed); 1: refused, the reason on stdout, naming the path.
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Which model family each reader belongs to is kept outside this public repository, in a file beside the
// records (reader-families: "<reader> <family>" per line; a reader not named there counts for nothing; `@approver`
// names the readers whose approve is enough alone, in one line, `@only:<family>` the readers that may speak for that family
// in the reads of two families, `@same:<approver>` the author names that may be that approver under another name, whose work
// it never approves alone, `@default` the family of a pull request with no trailer naming a model).
export function familyOf(name, families) {
  const key = name.toLowerCase();
  // Only a reader's own line: never a setting (`@...`), nor what every object inherits ("constructor").
  return !key.startsWith("@") && Object.hasOwn(families, key) ? families[key] : undefined;
}

/** The family a read counts for among the two: none when the family's `@only` line names other readers. */
export function speaksFor(reader, families) {
  const family = familyOf(reader, families);
  const only = family && families[`@only:${family}`];
  return !only || [only].flat().includes(reader.toLowerCase()) ? family : undefined;
}

/** Whether an author's name is the approver's own, or one the `@same` line says may be it. */
export function mayBe(author, approver, families) {
  return author === approver || [families[`@same:${approver}`] ?? []].flat().includes(author);
}

/** A glob as a RegExp: `**` any depth, `*` within a folder, `?` one character. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      i++;
      if (glob[i + 1] === "/") {
        i++;
        re += "(?:.*/)?";
      } else re += ".*";
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** Who wrote a commit: the models in its message's Co-Authored-By trailers. */
export function authorsOf(message) {
  // Only the trailers at the message's end: a line in its body that looks like one names nobody.
  // "Fix file: none" and "Fix file: none, because ..." (fixes/README.md) may stand among them, and no other words with a blank.
  const blocks = message.trim().split(/\n\s*\n/);
  let from = blocks.length;
  while (
    from > 1 &&
    blocks[from - 1]
      .split("\n")
      .every((l) => /^[\w-]+: |^Fix file: none(?:$|, because \S)|^\s+\S/.test(l))
  )
    from--;
  const names = [
    ...blocks
      .slice(from)
      .join("\n")
      .matchAll(/^Co-Authored-By:\s*([^\n]+)/gim),
  ].map((m) => {
    const value = m[1].toLowerCase().replace(/^claude\s+/, "");
    const terra = /^gpt[- ]6\.1[- ]+terra(?=[\s<]|$)/.test(value);
    if (terra) return "terra";
    return value.split(/\s+/)[0];
  });
  return [...new Set(names.map((n) => (n.startsWith("<") ? "claude" : n)))];
}

/** The known models a session's branch names, including its advisor. */
export function branchAuthor(branch, families) {
  const names = /^([a-z]+(?:-[a-z]+)*)-\d+\//.exec((branch ?? "").toLowerCase())?.[1];
  return names ? names.split("-").filter((name) => familyOf(name, families)) : [];
}

/** A standing verdict must come from outside every author and advisor. */
export function independentRead({ reads, messages, families, branch }) {
  const perCommit = messages.map(authorsOf);
  const authors = [...new Set([...perCommit.flat(), ...branchAuthor(branch, families)])];
  const unknown =
    !perCommit.length ||
    perCommit.some(
      (names) =>
        !names.length || names.some((name) => name === "claude" || !familyOf(name, families)),
    );
  const verdicts = reads.filter((r) =>
    /^verdict=(approve|none|low|medium|high|reject)$/.test(r.verdict),
  );
  if (
    verdicts.some(
      ({ reader }) =>
        familyOf(reader, families) &&
        !(unknown && familyOf(reader, families) === families["@default"]) &&
        !authors.some((author) => mayBe(author, reader, families)),
    )
  )
    return "";
  return `every read of it is by a model that wrote or advised it (${authors.join(", ") || "unknown"}). Get a read by another model.`;
}

/** The refusal, or "" when the reads suffice. */
export function check({ globs, paths, reads, messages, families, branch }) {
  const listed = paths.find((p) => globs.some((g) => globToRegExp(g).test(p)));
  if (!listed) return "";
  const named = branchAuthor(branch, families);
  // A trailer without a model ("Claude <...>") or with one the file does not know may hide an approver's own
  // commit, and the branch cannot say whose it is: then no approver counts alone.
  // Each commit is asked by itself: one that names nobody must not hide beside one that does.
  const perCommit = messages.map(authorsOf);
  const trailers = perCommit.flat();
  const unknown =
    !perCommit.length ||
    perCommit.some((a) => !a.length || a.some((n) => n === "claude" || !familyOf(n, families)));
  const authors = [...new Set([...trailers, ...named])];
  const authorFamilies = new Set(authors.map((a) => familyOf(a, families)).filter(Boolean));
  // A commit nobody claims is the default family's too, also beside commits of another family.
  if (unknown || !authorFamilies.size) authorFamilies.add(families["@default"]);
  const approving = reads.filter((r) => /^verdict=(approve|none|low)\b/.test(r.verdict));
  const approvers = [families["@approver"] ?? []].flat();
  const mayApprove = unknown
    ? []
    : approvers.filter((a) => !authors.some((n) => mayBe(n, a, families)));
  if (
    approving.some((r) => mayApprove.includes(r.reader) && r.verdict.startsWith("verdict=approve"))
  )
    return "";
  const others = new Set(
    approving.map((r) => speaksFor(r.reader, families)).filter((f) => f && !authorFamilies.has(f)),
  );
  if (others.size >= 2) return "";
  const need = mayApprove.length
    ? `an approve by ${mayApprove.join(" or ")}, or approving reads from two families other than the author's`
    : "approving reads from two families other than the author's";
  const have = [...new Set(approving.map((r) => r.reader))].join(", ") || "none";
  const silent = [...new Set(approving.map((r) => r.reader))].filter(
    (n) => familyOf(n, families) && !speaksFor(n, families),
  );
  const not = silent.length
    ? ` A read by ${silent.join(" or ")} does not count for a sensitive path.`
    : "";
  const why = unknown ? " A commit does not name a known model in Co-Authored-By." : "";
  return `${listed} is on the sensitive list (scripts/sensitive-paths.txt): its head needs ${need} (approving so far: ${have}).${not}${why}`;
}

// Run as a command, also through a symlink or a path with characters a URL encodes; otherwise nothing runs and the
// caller would see no output, so a pass prints exactly `ok` and the caller refuses anything else.
if (
  process.argv[1] &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
) {
  const [listFile, readFile, msgFile, famFile, branch] = process.argv.slice(2);
  const families = Object.fromEntries(
    readFileSync(famFile, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => l.trim().split(/\s+/))
      .map(([name, ...rest]) => [name.toLowerCase(), rest.map((r) => r.toLowerCase())])
      .map(([name, rest]) => [
        name,
        name === "@approver" || /^@(?:only|same):/.test(name) ? rest : rest[0],
      ]),
  );
  const globs = readFileSync(listFile, "utf8")
    .split("\n")
    .map((l) => l.replace(/#.*/, "").trim())
    .filter(Boolean);
  const paths = readFileSync(0, "utf8").split("\n").filter(Boolean);
  let verdictSince = "";
  try {
    verdictSince = readFileSync(join(dirname(famFile), "verdict-since"), "utf8").trim();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const reads = readFileSync(readFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const f = l.split(" ");
      const verdict = f[5] ?? "";
      return {
        reader: f[3]?.toLowerCase(),
        verdict:
          !verdict.startsWith("verdict=") && verdictSince && f[4] < verdictSince
            ? "verdict=none"
            : verdict,
      };
    })
    .filter((r) => r.reader !== "weighed" && r.reader !== "merge-green");
  const messages = readFileSync(msgFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const independent = independentRead({ reads, messages, families, branch });
  if (independent) {
    console.log(independent);
    process.exit(1);
  }
  const why = check({
    globs,
    paths,
    reads,
    messages,
    families,
    branch,
  });
  if (why) {
    console.log(why);
    process.exit(1);
  }
  console.log("ok");
}
