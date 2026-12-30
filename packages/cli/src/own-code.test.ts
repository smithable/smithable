import { appendFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { CUSTOM_CODE } from "./custom-code.js";
import { generate } from "./generate.js";
import { ownCode } from "./own-code.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const SPEC = `smithable: 0.1
app: { name: Shop }
models:
  Order: { fields: { number: string! } }
actions:
  plan: { custom: true, input: { order: Order! }, intent: Plan it. }
pages:
  orders: { crud: Order, actions: [plan] }
`;
const PLAN = "src/custom/actions/plan.ts";
const quiet = { out: () => {}, err: () => {} };

const put = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};

async function app(): Promise<string> {
  const dir = tempDir("smithable-own-code-");
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  expect(await generate(dir, quiet, { tools: false, force: false })).toBe(0);
  return dir;
}

/** Each file with its kind, those under another with theirs. */
const kinds = (dir: string) =>
  Object.fromEntries(
    ownCode(dir).groups.flatMap((g) =>
      g.files.flatMap((f) => [f.path, ...f.with].map((path) => [path, g.kind])),
    ),
  );

test("an app with only what Smithable started has no file written by the owner", async () => {
  const dir = await app();
  expect(kinds(dir)[PLAN]).toBe("starter");
  expect(Object.values(kinds(dir)).every((k) => k === "starter")).toBe(true);
  rmSync(join(dir, "src/custom"), { recursive: true });
  expect(ownCode(dir)).toEqual({
    groups: [],
    unknown: [],
    none: "Everything in this app is made by Smithable.",
  });
});

test("one byte makes a started file the owner's, and its test stands under it", async () => {
  const dir = await app();
  appendFileSync(join(dir, PLAN), "\n");
  put(dir, "src/custom/actions/plan.test.ts", "// a test\n");
  put(dir, "src/custom/note.txt", "kept\n");
  const list = ownCode(dir);
  const yours = list.groups.find((g) => g.kind === "yours");
  expect(yours?.files).toContainEqual({ path: PLAN, with: ["src/custom/actions/plan.test.ts"] });
  expect(yours?.files).toContainEqual({ path: "src/custom/note.txt", with: [] });
  expect(list.none).toBeUndefined();
});

test("a test beside an untouched file is the owner's, on its own line", async () => {
  const dir = await app();
  put(dir, "src/custom/actions/plan.test.ts", "// a test\n");
  expect(kinds(dir)[PLAN]).toBe("starter");
  expect(kinds(dir)["src/custom/actions/plan.test.ts"]).toBe("yours");
});

test("outside the surface by choice, a file changed by hand, and links that lead round", async () => {
  const dir = await app();
  put(dir, "src/custom/merge.ts", 'import { db } from "#/db";\n\nexport const merge = () => db;\n');
  put(dir, CUSTOM_CODE, '{"version":2,"own":["src/custom/merge.ts"],"outside":{}}\n');
  appendFileSync(join(dir, "src/db/schema.ts"), "// by hand\n");
  symlinkSync(".", join(dir, "src/custom/loop"));
  symlinkSync("../../smithable.yml", join(dir, "src/custom/spec"));
  expect(kinds(dir)).toMatchObject({
    "src/custom/merge.ts": "outside",
    "src/db/schema.ts": "edited",
    "src/custom/loop": "link",
    "src/custom/spec": "link",
  });
});

test("src/custom itself as a link is named and not walked", async () => {
  const dir = await app();
  rmSync(join(dir, "src/custom"), { recursive: true });
  put(dir, "elsewhere/secret.ts", "// not listed\n");
  symlinkSync("../elsewhere", join(dir, "src/custom"));
  expect(kinds(dir)).toEqual({ "src/custom": "link" });
});

test("what cannot be told is said, and the app is never said to be all Smithable's", async () => {
  const dir = await app();
  rmSync(join(dir, "src/custom"), { recursive: true });
  put(dir, ".smithable/files.json", "{");
  put(dir, CUSTOM_CODE, "{");
  const damaged = ownCode(dir);
  expect(damaged.unknown).toHaveLength(2);
  expect(damaged.none).toBeUndefined();
  writeFileSync(join(dir, "smithable.yml"), "app: [\n");
  expect(ownCode(dir).unknown).toHaveLength(3);
});

test("own --list writes the list and changes nothing", async () => {
  const dir = await app();
  appendFileSync(join(dir, PLAN), "\n");
  const io = captureIo();
  expect(await run(["own", "--list", "--dir", dir], io)).toBe(0);
  expect(io.stdout).toContain(`Written by you:\n  ${PLAN}\n`);
});
