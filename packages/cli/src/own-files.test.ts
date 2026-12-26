// Generating never writes over what Smithable did not write itself: a file of the project's own
// where Smithable now makes one, or an edit while the record of what Smithable wrote is gone.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { generate, readRecord } from "./generate.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const RECORD = ".smithable/files.json";
const KIT = "src/kit/access.ts";
const OWN = "public/manifest.webmanifest";

function put(dir: string, path: string, text: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}
const text = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");

function project(): string {
  const dir = tempDir("smithable-own-files-");
  put(
    dir,
    "smithable.yml",
    "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Note: { fields: { title: string! } }\npages:\n  notes: { crud: Note }\n",
  );
  put(dir, "smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
  return dir;
}
async function run(dir: string, flags: { force?: boolean; overwrite?: string[] } = {}) {
  const io = captureIo();
  const code = await generate(dir, io, { tools: false, force: false, ...flags });
  return { code, err: io.stderr };
}
/** The record as an earlier engine left it, which did not make this file. */
function unrecorded(dir: string, path: string): void {
  const { files } = readRecord(dir);
  delete files[path];
  put(dir, RECORD, JSON.stringify({ files }));
}

test("a file of the project's own is kept where Smithable now makes one, and named", async () => {
  const dir = project();
  expect(await run(dir)).toMatchObject({ code: 0 });
  const made = text(dir, OWN);
  unrecorded(dir, OWN);
  put(dir, OWN, '{ "name": "Mine" }');
  put(dir, "smithable.yml", text(dir, "smithable.yml").replace("title: string!", "title: string"));
  const before = [text(dir, RECORD), text(dir, "src/generated/note.schema.ts")];

  const refused = await run(dir);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(
    `the project's own, and Smithable now makes files with the same names:\n  ${OWN}\nNothing was written.`,
  );
  expect(text(dir, OWN)).toBe('{ "name": "Mine" }');
  // Nothing else either.
  expect([text(dir, RECORD), text(dir, "src/generated/note.schema.ts")]).toEqual(before);

  // Moved away, or replaced on purpose, the app goes on, and the file is Smithable's from then.
  put(dir, "public/mine.webmanifest", text(dir, OWN));
  rmSync(join(dir, OWN));
  expect(await run(dir)).toMatchObject({ code: 0 });
  expect(text(dir, OWN)).toBe(made);
  unrecorded(dir, OWN);
  put(dir, OWN, "mine again");
  expect(await run(dir, { force: true })).toMatchObject({ code: 0 });
  expect(text(dir, OWN)).toBe(made);
  expect(readRecord(dir).files).toHaveProperty([OWN]);
});

test("a file that already is what Smithable writes is taken as it is; a folder in its place is not", async () => {
  const dir = project();
  await run(dir);
  unrecorded(dir, OWN);
  expect(await run(dir)).toMatchObject({ code: 0 });
  expect(readRecord(dir).files).toHaveProperty([OWN]);
  unrecorded(dir, OWN);
  rmSync(join(dir, OWN));
  put(dir, `${OWN}/a.txt`, "a");
  expect((await run(dir)).err).toContain(`  ${OWN}\n`);
  expect(text(dir, `${OWN}/a.txt`)).toBe("a");
});

test.each([
  ["cannot be read", '<<<<<<< HEAD\n{ "files": [] }\n=======\n{ "files": [] }\n>>>>>>> other\n'],
  ["cannot be read", "{}"],
  ["is missing", undefined],
])("without the record of what Smithable wrote nothing is written (%s)", async (why, record) => {
  const dir = project();
  await run(dir);
  put(dir, KIT, `${text(dir, KIT)}// my edit\n`);
  if (record === undefined) rmSync(join(dir, RECORD));
  else put(dir, RECORD, record);
  const refused = await run(dir);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(`${RECORD} ${why}`);
  expect(refused.err).toContain(`git checkout HEAD -- ${RECORD}`);
  expect(text(dir, KIT)).toContain("// my edit");
  expect(existsSync(join(dir, RECORD))).toBe(record !== undefined);
  // Asked for outright, every file of Smithable's is written anew.
  expect(await run(dir, { force: true })).toMatchObject({ code: 0 });
  expect(text(dir, KIT)).not.toContain("// my edit");
  expect(readRecord(dir).files).toHaveProperty([KIT]);
});

test.each([
  '{ "files": [{}] }',
  '{ "files": [{ "path": "", "sha256": "HASH" }] }',
  '{ "files": [{ "path": "src/kit/access.ts", "sha256": "short" }] }',
  '{ "files": { "src/kit/access.ts": 1 } }',
  '{ "files": [], "contractStubs": [{ "path": "src/custom/queries/a.ts" }] }',
  '{ "files": [], "contractStubs": null }',
  "null",
])(
  "a record with a part that is not one is not used, also where no file is edited (%s)",
  async (saved) => {
    const dir = project();
    await run(dir);
    const record = saved.replace("HASH", "a".repeat(64));
    put(dir, RECORD, record);
    const refused = await run(dir);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`${RECORD} cannot be read`);
    expect(refused.err).toContain(`git checkout HEAD -- ${RECORD}`);
    expect(text(dir, RECORD)).toBe(record);
  },
);

test("a record as the first versions wrote it is read, and a lock that cannot be read still says there was one", async () => {
  const dir = project();
  await run(dir);
  put(dir, RECORD, JSON.stringify({ files: readRecord(dir).files }));
  expect(await run(dir)).toMatchObject({ code: 0 });
  rmSync(join(dir, RECORD));
  put(dir, "smithable.lock", "<<<<<<< HEAD");
  expect(await run(dir)).toMatchObject({
    code: 1,
    err: expect.stringContaining(`${RECORD} is missing`),
  });
});
