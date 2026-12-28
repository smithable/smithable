// Redo brings the pictures and the film a change brought, from its own commit, asks again before it
// takes values away, and sets again a part of the spec that was edited by its path.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { canRedo, redo } from "./redo.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undo, undoChange } from "./undo.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

const RECORDS = "public/images/pictures.json";

function project(): string {
  const dir = tempDir("smithable-redo-files-");
  const files = {
    ".gitignore": "data/\n",
    "smithable.yml":
      "smithable: 0.1\napp: { name: Pots }\nmodels:\n  Pot:\n    fields: { name: string!, notes: text }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n  pots: { crud: Pot }\n",
    "smithable.content.yml":
      "smithableContent: 0.1\npages:\n  home:\n    hero:\n      title: Pots\n      image: { src: images/hero.webp, alt: A shelf }\n",
    "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\n",
  };
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text);
  ensureRepository(dir);
  return dir;
}
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
const text = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
async function op(
  dir: string,
  name: string,
  args: Record<string, unknown>,
  brought: Record<string, string> = {},
): Promise<string> {
  const io = captureIo();
  const files = Object.entries(brought).map(([path, of]) => ({ path, bytes: Buffer.from(of) }));
  expect(await runOperation(dir, io, name, args, { yes: true, files }), io.stderr).toBe(0);
  return head(dir);
}
async function undone(dir: string) {
  const io = captureIo();
  expect(await undo(dir, io, undefined, { yes: true }), io.stderr).toBe(0);
}
async function redone(dir: string) {
  const io = captureIo();
  expect(await redo(dir, io), io.stderr).toBe(0);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
}

test.each([
  ["setLogo", { alt: "The mark" }, "images/logo.png"],
  ["setSectionPicture", { page: "home", section: "hero", alt: "A jug" }, "images/jug.webp"],
  ["setSectionFilm", { page: "home", section: "hero" }, "images/kiln.mp4"],
])("%s undone and made again has its file and its record", async (name, args, src) => {
  const dir = project();
  const file = `public/${src}`;
  const records = { [src.slice(7)]: { source: "own", author: "Ada" } };
  await op(dir, name, { ...args, src }, { [file]: "bytes", [RECORDS]: JSON.stringify(records) });
  await undone(dir);
  expect(existsSync(join(dir, file))).toBe(false);
  await redone(dir);
  expect(text(dir, file)).toBe("bytes");
  expect(text(dir, "smithable.content.yml")).toContain(src);
  expect(JSON.parse(text(dir, RECORDS))).toEqual(records);
});

test("a logo replaced in place comes again over the older one", async () => {
  const dir = project();
  const args = { src: "images/logo.png", alt: "The mark" };
  await op(dir, "setLogo", args, { "public/images/logo.png": "old" });
  await op(dir, "setLogo", { ...args, alt: "The new" }, { "public/images/logo.png": "new" });
  await undone(dir);
  expect(text(dir, "public/images/logo.png")).toBe("old");
  await redone(dir);
  expect(text(dir, "public/images/logo.png")).toBe("new");
});

test("an earlier change made again leaves the record of a picture that came after it", async () => {
  const dir = project();
  const own = (author: string) => ({ source: "own", author });
  const first = await op(
    dir,
    "setLogo",
    { src: "images/logo.png", alt: "The mark" },
    {
      "public/images/logo.png": "mark",
      [RECORDS]: JSON.stringify({ "logo.png": own("Ada") }),
    },
  );
  const both = { "jug.webp": own("Bo"), "logo.png": own("Ada") };
  await op(
    dir,
    "editSpec",
    { path: ["app", "description"], value: "Jugs" },
    { "public/images/jug.webp": "jug", [RECORDS]: JSON.stringify(both) },
  );
  const io = captureIo();
  expect(await undoChange(dir, io, first, { yes: true }), io.stderr).toBe(0);
  expect(JSON.parse(text(dir, RECORDS))).toEqual({ "jug.webp": own("Bo") });
  await redone(dir);
  expect(JSON.parse(text(dir, RECORDS))).toEqual(both);
  expect(text(dir, "public/images/logo.png")).toBe("mark");
});

test("a removal asks again, and is made only with the answer", async () => {
  const dir = project();
  await op(dir, "removeField", { model: "Pot", field: "notes" });
  await undone(dir);
  const at = head(dir);
  const io = captureIo();
  expect(await redo(dir, io)).toBe(1);
  expect(io.stderr).toMatch(/notes.*\nRun again with --yes to apply it\./s);
  expect(head(dir)).toBe(at);
  expect(canRedo(dir)).toBe(true);
  expect(await redo(dir, captureIo(), { yes: true })).toBe(0);
  expect(text(dir, "smithable.yml")).not.toContain("notes");
});

test("in Studio the answer is the digest of what was shown, never another", async () => {
  const dir = project();
  await op(dir, "removeField", { model: "Pot", field: "notes" });
  await undone(dir);
  const offered: string[] = [];
  const ask = (digest?: string) =>
    redo(dir, captureIo(), {
      confirmation: {
        project: "p",
        digest,
        mediaChoice: true,
        offer: (next, impact) => {
          expect(impact).toContain("notes");
          offered.push(next);
        },
      },
    });
  expect(await ask()).toBe(1);
  expect(await ask("0".repeat(64))).toBe(1);
  expect(text(dir, "smithable.yml")).toContain("notes");
  expect(offered[1]).toBe(offered[0]);
  expect(await ask(offered[0])).toBe(0);
  expect(offered).toHaveLength(2);
  expect(text(dir, "smithable.yml")).not.toContain("notes");
});

test("a part edited by its path is set again, in a companion file too", async () => {
  const dir = project();
  await op(dir, "editSpec", { path: ["app", "description"], value: "Pots and jugs." });
  await op(dir, "editSpec", {
    file: "smithable.content.yml",
    path: ["pages", "home", "hero", "title"],
    value: "Jugs",
  });
  await undone(dir);
  await undone(dir);
  await redone(dir);
  expect(text(dir, "smithable.yml")).toContain("Pots and jugs.");
  await redone(dir);
  expect(text(dir, "smithable.content.yml")).toContain("title: Jugs");
  expect(canRedo(dir)).toBe(false);
});

test("the app's runtime brought up to date after an undo leaves the redo", async () => {
  const dir = project();
  await op(dir, "editSpec", { path: ["app", "name"], value: "Jugs" });
  await undone(dir);
  git(dir, [
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    `smithable: Update app runtime\n\nSmithable-Runtime: ${"a".repeat(64)}`,
  ]);
  expect(canRedo(dir)).toBe(true);
  await redone(dir);
  expect(text(dir, "smithable.yml")).toContain("name: Jugs");
});
