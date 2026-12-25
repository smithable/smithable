import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { STARTER_TEXTS } from "@smithable/ai";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { complete, script } from "./completion.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const dir = tempDir("smithable-complete-");
writeFileSync(
  join(dir, "smithable.yml"),
  `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields: { name: string!, email: email }
  Order:
    fields: { number: string!, customer: Customer! }
pages:
  customers: { crud: Customer }
`,
);
writeFileSync(
  join(dir, "smithable.auth.yml"),
  "smithableAuth: 0.1\nsignIn: none\nroles:\n  admin: { description: Admin. }\n",
);

test("an operation's arguments complete with the names in the project's spec", () => {
  expect(complete(["op", "addField"], "", dir)).toEqual(["Customer", "Order"]);
  expect(complete(["op", "removeField", "Customer"], "e", dir)).toEqual(["email"]);
  // A new field is a new name: nothing to complete.
  expect(complete(["op", "addField", "Customer"], "e", dir)).toEqual([]);
  expect(complete(["op", "renameField", "Order"], "", dir)).toEqual(["number", "customer"]);
  expect(complete(["op", "setSearch"], "", dir)).toEqual(["customers"]);
  expect(complete(["op", "grant"], "", dir)).toEqual(["admin", "member"]);
  expect(complete(["op", "grant", "member", "write"], "", dir)).toEqual(["Customer", "Order"]);
  expect(complete(["op", "grant", "member", "pages"], "", dir)).toEqual(["customers"]);
  expect(complete(["op", "addField", "Customer", "phone"], "", dir)).toEqual([]);
});

test("concepts complete for inspect and code, and hooks is a code target", () => {
  expect(complete(["code"], "h", dir)).toEqual(["hooks"]);
  expect(complete(["inspect"], "field:Order.", dir)).toEqual([
    "field:Order.number",
    "field:Order.customer",
  ]);
  expect(complete(["customize"], "", dir)).toEqual(["page:customers"]);
});

test("outside a project, only what needs no spec completes", () => {
  expect(complete(["op", "addField"], "", tempDir("empty-"))).toEqual([]);
  expect(complete(["new", "--starter"], "", dir)).toEqual(Object.keys(STARTER_TEXTS));
  expect(complete(["new", "--starter"], "p", dir)).toEqual(["product", "painter"]);
});

test("two dashes complete with the command's options, asked as each shell asks", async () => {
  const asked = async (...words: string[]) => {
    const io = captureIo();
    expect(await run(["__complete", "--", ...words], io)).toBe(0);
    return io.stdout.split("\n").filter(Boolean);
  };
  const undo = ["--help", "--change", "--check", "--yes", "--dir"];
  expect(await asked("undo", "--", "--")).toEqual(undo);
  expect(await asked("undo", "--", "--c")).toEqual(["--change", "--check"]);
  expect(await asked("--", "--")).toEqual(["--help", "--version", "--dir"]);
  // Nothing typed yet, given as an empty word or left out.
  expect(await asked("completion", "--", "")).toEqual(["bash", "zsh", "fish"]);
  expect(await asked("completion", "--")).toEqual(["bash", "zsh", "fish"]);
  expect(await asked("--", "und")).toEqual(["undo"]);
  // Completing never waits for the secrets the option reads from standard input.
  expect(await asked("studio", "--secrets-stdin", "--", "--ho")).toEqual(["--host", "--home"]);
  expect(await asked("op", "addField", "--", "--")).toEqual(
    expect.arrayContaining(["--yes", "--verify", "--formula"]),
  );
});

test("an option's value is no word of its own, and --dir names the project", () => {
  expect(complete(["op", "--dir", dir], "addFie")).toContain("addField");
  expect(complete(["op", "--dir", dir, "addField"], "")).toEqual(["Customer", "Order"]);
  expect(complete(["op", "--dir=.", "removeField", "--yes", "Customer"], "e", dir)).toEqual([
    "email",
  ]);
  expect(complete(["undo", "--change"], "", dir)).toEqual([]);
});

test("in bash a word with a colon is one word, and only its last piece is replaced", () => {
  const typed = (...words: string[]) => {
    const program = `${script("bash")}
smithable() { shift 2; printf '%s|' "$@" >&2; printf 'model:Customer\\nmodel:Cup\\n'; }
eval "$(declare -f _smithable | sed 's#2> */dev/null##')"
COMP_WORDS=(smithable ${words.map((w) => `'${w}'`).join(" ")}); COMP_CWORD=${words.length}
_smithable; printf '%s\\n' "\${COMPREPLY[@]}"`;
    const { stdout, stderr } = spawnSync("bash", ["-c", program], { encoding: "utf8" });
    return { asked: stderr, replies: stdout.trim().split("\n") };
  };
  const pieces = { asked: "inspect|--|model:Cu|", replies: ["Customer", "Cup"] };
  expect(typed("inspect", "model", ":", "Cu")).toEqual(pieces);
  expect(typed("inspect", "model", ":")).toEqual({ ...pieces, asked: "inspect|--|model:|" });
  // Where bash is told not to split at a colon, the whole word is replaced.
  expect(typed("inspect", "model:Cu")).toEqual({
    ...pieces,
    replies: ["model:Customer", "model:Cup"],
  });
  expect(typed("undo", "--").asked).toBe("undo|--|--|");
  expect(typed("undo", "").asked).toBe("undo|--||");
  expect(typed("un").asked).toBe("--|un|");
  expect(typed("op", "--dir", "=", ".", "addField", "").asked).toBe("op|--dir=.|addField|--||");
});
