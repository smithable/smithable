import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { proposeFor } from "./ask.js";
import { labOf, placeOf, reloadTexts } from "./proposal.js";
import { labAdmin } from "./studio.js";

const SPEC =
  "smithable: 0.1\napp: { name: Roofs, description: Roof repair }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n";
const CONTENT =
  "smithableContent: 0.1\npages:\n  home:\n    title: Roofs\n    hero: { title: Dry roofs, subtitle: We fix leaks the same week. }\n";

function project() {
  const dir = mkdtempSync(join(tmpdir(), "lab-"));
  mkdirSync(join(dir, "public/images"), { recursive: true });
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, "smithable.content.yml"), CONTENT);
  writeFileSync(join(dir, "public/images/hero.webp"), "roof-a");
  writeFileSync(
    join(dir, "public/images/pictures.json"),
    JSON.stringify({ "hero.webp": { generated: true, version: "v1", entry: "roof-a" } }),
  );
  return dir;
}

const quiet = () => {
  const said: string[] = [];
  return { io: { out: (t: string) => said.push(t), err: (t: string) => said.push(t) }, said };
};

type Proposed = Awaited<ReturnType<typeof proposeFor>>;
const change = (operations: { op: string; args: Record<string, unknown> }[]): Proposed =>
  ({
    kind: "change",
    operations: operations.map((o) => ({ ...o, description: o.op, destructive: false })),
    usage: [],
  }) as unknown as Proposed;

test("each placed picture says where it is in words", () => {
  expect(placeOf("logo.webp")).toBe("every page, the mark");
  expect(placeOf("hero.webp")).toBe("the landing page, at the top");
  expect(placeOf("samples/work-order-2.webp")).toBe("work order records, picture 2");
});

test("the lab lists the pictures with their place and the texts by page and section", () => {
  const dir = project();
  try {
    const lab = labOf(dir);
    expect(lab.pictures.map((p) => [p.file, p.place])).toEqual([
      ["hero.webp", "the landing page, at the top"],
    ]);
    expect(lab.texts).toContainEqual({ page: "home", texts: { title: "Roofs" } });
    expect(lab.texts).toContainEqual({
      page: "home",
      section: "hero",
      texts: { title: "Dry roofs", subtitle: "We fix leaks the same week." },
    });
    expect(lab.samples).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a section's texts drafted again are applied as one setTexts on that section", async () => {
  const dir = project();
  try {
    let asked = "";
    const applied: unknown[] = [];
    const { io, said } = quiet();
    const code = await reloadTexts(dir, io, "home", "hero", {
      propose: async (_d, _io, request) => {
        asked = request;
        return change([
          {
            op: "setTexts",
            args: { texts: { "pages.home.hero.title": "Roofs that stay dry" } },
          },
        ]);
      },
      apply: async (_d, _io, _request, proposal) => {
        applied.push(proposal.operations);
        return 0;
      },
    });
    expect(code).toBe(0);
    expect(asked).toContain("pages.home.hero.title, pages.home.hero.subtitle");
    expect(applied).toHaveLength(1);
    expect(said.join("")).toContain("Undo puts the last ones back");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a proposal that reaches past the section, or is not one setTexts, changes nothing", async () => {
  const dir = project();
  try {
    for (const proposed of [
      change([{ op: "setTexts", args: { texts: { "pages.home.title": "Other" } } }]),
      change([
        { op: "setTexts", args: { texts: { "pages.home.hero.title": "A" } } },
        { op: "setText", args: { path: ["pages", "home", "title"], text: "B" } },
      ]),
      change([{ op: "setTexts", args: { texts: { "pages.home.hero.title": "" } } }]),
      change([
        { op: "setTexts", args: { texts: { "pages.home.hero.title": "A" }, language: "sv" } },
      ]),
    ]) {
      let applied = false;
      const { io, said } = quiet();
      const code = await reloadTexts(dir, io, "home", "hero", {
        propose: async () => proposed,
        apply: async () => {
          applied = true;
          return 0;
        },
      });
      expect(code).toBe(1);
      expect(applied).toBe(false);
      expect(said.join("")).toContain("Nothing was changed");
    }
    const { io, said } = quiet();
    expect(await reloadTexts(dir, io, "home", "nowhere")).toBe(1);
    expect(said.join("")).toContain("has no texts to draft again");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the lab is for whoever runs Studio locally, and behind the service only on its header with the token", () => {
  expect(labAdmin({}, undefined, undefined)).toBe(true);
  const header = { "x-smithable-service-admin": "1" };
  expect(labAdmin(header, "0.0.0.0", "token")).toBe(true);
  expect(labAdmin({}, "0.0.0.0", "token")).toBe(false);
  expect(labAdmin({ "x-smithable-service-admin": "yes" }, "0.0.0.0", "token")).toBe(false);
  // --insecure: no token, so the header could come from anyone.
  expect(labAdmin(header, "0.0.0.0", undefined)).toBe(false);
});
