// A change says in its marker that it writes in the database before it moves seeded records to new
// pictures, and before it ends a removed sample user's sessions: cut off from there on, it goes back.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import type * as database from "./database.js";
import { ensureRepository } from "./git.js";
import { runOperation } from "./op.js";
import type * as pictureStyle from "./picture-style.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

let dir = "";
/** Which write began, and what the marker said then. */
const wrote: unknown[] = [];
const mark = (write: string) =>
  wrote.push([
    write,
    JSON.parse(readFileSync(join(dir, ".git/smithable-op-in-progress.json"), "utf8")).wrote,
  ]);

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));
vi.mock("./picture-style.js", async (actual) => ({
  ...(await actual<typeof pictureStyle>()),
  // One picture to swap, without the image library.
  placeStyle: vi.fn(async () => ({
    files: [],
    planned: {},
    texts: [],
    kept: [],
    swaps: [{ from: new Uint8Array([1]), to: new Uint8Array([2]), generated: true }],
  })),
  reseedPictures: vi.fn(() => {
    mark("pictures");
    return 0;
  }),
}));
vi.mock("./database.js", async (actual) => ({
  ...(await actual<typeof database>()),
  endSessions: vi.fn(() => {
    mark("sessions");
    return false;
  }),
}));

beforeEach(() => {
  wrote.length = 0;
  dir = tempDir("smithable-write-mark-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shared }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\ndefaultAccess: shared\nsignIn:\n  providers: [email]\n  selfSignUp: true\nroles:\n  admin: { description: The owner }\n  sales: { description: Sells, pages: all, create: all, write: all }\nadmins: [owner@example.com]\n",
  );
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
});

test("the marker says so before seeded records take new pictures", async () => {
  const io = captureIo();
  const args = { style: "pastel" };
  expect(await runOperation(dir, io, "setPictureStyle", args, { yes: true }), io.stderr).toBe(0);
  expect(wrote).toEqual([["pictures", true]]);
});

test("the marker says so before a removed sample user's sessions end", async () => {
  const io = captureIo();
  const maja = { name: "Maja", role: "sales" };
  expect(await runOperation(dir, io, "addSampleUser", maja, { yes: true }), io.stderr).toBe(0);
  expect(wrote).toEqual([]);
  const gone = { name: "Maja" };
  expect(await runOperation(dir, io, "removeSampleUser", gone, { yes: true }), io.stderr).toBe(0);
  expect(wrote).toEqual([["sessions", true]]);
});
