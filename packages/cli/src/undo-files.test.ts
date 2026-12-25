// Undoing an earlier change takes its pictures back with its words, and says so when nothing of it
// can be taken back, instead of a commit that undoes nothing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test, vi } from "vitest";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { styleRules } from "./style-rules.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoChange } from "./undo.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

const LOGO = "public/images/logo.png";
const RECORDS = "public/images/pictures.json";

function project(): string {
  const dir = tempDir("smithable-undo-files-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer:\n    fields: { name: string! }\npages:\n  customers: { crud: Customer }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  return dir;
}
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
async function op(
  dir: string,
  name: string,
  args: Record<string, unknown>,
  files: Record<string, string> = {},
): Promise<string> {
  const io = captureIo();
  const brought = Object.entries(files).map(([path, text]) => ({ path, bytes: Buffer.from(text) }));
  expect(await runOperation(dir, io, name, args, { yes: true, files: brought }), io.stderr).toBe(0);
  return head(dir);
}
/** A change made beside the operations, as code and imports are, with these files. */
function commit(dir: string, message: string, files: Record<string, string> = {}): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", `smithable: ${message}`]);
  return head(dir);
}
const later = (dir: string) => op(dir, "editSpec", { path: ["app", "name"], value: "Store" });
const logo = (dir: string, bytes: string, records?: object) =>
  op(
    dir,
    "setLogo",
    { src: "images/logo.png", alt: "The mark" },
    { [LOGO]: bytes, ...(records ? { [RECORDS]: JSON.stringify(records) } : {}) },
  );
const read = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");

/** Both the question and the undo refuse with these words, and nothing is written. */
async function refuses(dir: string, change: string, words: string) {
  const at = head(dir);
  for (const check of [true, false]) {
    const io = captureIo();
    expect(await undoChange(dir, io, change, { check, yes: true })).toBe(1);
    expect(io.stderr).toContain(words);
    expect(io.stdout).toBe("");
  }
  expect(head(dir)).toBe(at);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
}

test("an earlier import says that its records stay, and where to delete them", async () => {
  const dir = project();
  const change = commit(
    dir,
    'Import customers from a CSV text\n\nSmithable-Op: {"op":"importRecords","args":{"model":"Customer"}}\nSmithable-Imported: {"table":"customers","at":5}\n',
  );
  await later(dir);
  await refuses(
    dir,
    change,
    'Cannot undo "Import customers from a CSV text": the records it added stay. Delete them in the app, in its list of customers.',
  );
});

test("an earlier style rule and a page of one's own are named as the app's own code", async () => {
  const dir = project();
  const io = captureIo();
  const rule = '[data-part="title"] { font-weight: bold }';
  expect(await styleRules(dir, io, ["add", rule]), io.stderr).toBe(0);
  const style = head(dir);
  const page = commit(dir, "Make the page customers your own", {
    "src/custom/pages/customers.tsx": "export function CustomersPage() {}\n",
  });
  await later(dir);
  await refuses(dir, style, "it wrote only the app's own code (src/custom/styles.css)");
  await refuses(dir, page, "it wrote only the app's own code (src/custom/pages/customers.tsx)");
});

test("a change of generated files only, and one taken back since, say so", async () => {
  const dir = project();
  const upgrade = commit(dir, "Update the app", { "src/kit/button.ts": "export {};\n" });
  const named = await later(dir);
  await op(dir, "editSpec", { path: ["app", "name"], value: "Shop" });
  await op(dir, "addField", { model: "Customer", field: "phone", type: "string" });
  await refuses(dir, upgrade, "it changed nothing in the spec. To take it back, undo the changes");
  await refuses(dir, named, "nothing of it is left to take back.");
});

test("an earlier logo goes with its words, and the one before it comes back", async () => {
  const dir = project();
  const first = await logo(dir, "one", { "logo.png": { generated: true } });
  const second = await logo(dir, "two", { "logo.png": { generated: false } });
  await later(dir);
  await refuses(dir, first, `a later change replaced the same picture (${LOGO})`);

  // Only the picture differs: the words of both are the same.
  const io = captureIo();
  expect(await undoChange(dir, io, second), io.stderr).toBe(0);
  expect(read(dir, LOGO)).toBe("one");
  expect(JSON.parse(read(dir, RECORDS))).toEqual({ "logo.png": { generated: true } });
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");

  expect(await undoChange(dir, io, first), io.stderr).toBe(0);
  expect(existsSync(join(dir, LOGO))).toBe(false);
  expect(JSON.parse(read(dir, RECORDS))).toEqual({});
  expect(existsSync(join(dir, "smithable.content.yml"))).toBe(false);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
});

test("a picture that something else names by now stays", async () => {
  const dir = project();
  const first = await logo(dir, "one");
  await op(dir, "editSpec", { path: ["app", "description"], value: "See images/logo.png" });
  const io = captureIo();
  expect(await undoChange(dir, io, first), io.stderr).toBe(0);
  expect(read(dir, LOGO)).toBe("one");
  expect(existsSync(join(dir, "smithable.content.yml"))).toBe(false);
});

test("an earlier picture style is refused, since the sample records hold its pictures", async () => {
  const dir = project();
  const change = commit(
    dir,
    'Use the pictures of the style ink\n\nSmithable-Op: {"op":"setPictureStyle","args":{"style":"ink"}}\n',
    { "public/images/hero.webp": "ink" },
  );
  await later(dir);
  await refuses(dir, change, "the sample records would keep its pictures");
});

test("undo brings a removed field's and a removed kind's texts back with them, byte for byte", async () => {
  const dir = project();
  const spec =
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer:\n    fields: { name: string!, phone: string }\n  # Kept for the office.\n  Note:\n    fields: { text: string! }\npages:\n  customers: { crud: Customer }\n  price:\n    calculator:\n      fields: { width: decimal, height: decimal, area: { type: decimal, formula: width * 2 } }\n";
  for (const [texts, name, args] of [
    [
      "  Customer:\n    fields:\n      phone: { label: Call }   # not Phone\n",
      "removeField",
      { model: "Customer", field: "phone" },
    ],
    ["  Note:\n    label:   Memo\n", "editSpec", { path: ["models", "Note"], value: null }],
    [
      "  Note: { label: Memo }\npages:\n  price:\n    fields:\n      height:   { label: Tall }\n",
      "removeField",
      { model: "price", field: "height" },
    ],
  ] as const) {
    const files = {
      "smithable.yml": spec,
      "smithable.content.yml": `smithableContent: 0.1\n\nmodels:\n${texts}`,
    };
    commit(dir, "Write the files", files);
    const change = await op(dir, name, args);
    expect(read(dir, "smithable.content.yml")).not.toMatch(/Call|Memo\n$|Tall/);
    const io = captureIo();
    expect(await undoChange(dir, io, change, { yes: true }), io.stderr).toBe(0);
    for (const [file, text] of Object.entries(files)) expect(read(dir, file)).toBe(text);
  }
});
