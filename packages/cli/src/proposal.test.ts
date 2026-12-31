import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PausedError, type Provider } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { writeDraft } from "./content-draft.js";
import { generate } from "./generate.js";
import { git } from "./git.js";
import { type LibraryVersion, sha256, type VersionEntry } from "./picture-style.js";
import { libraryBase } from "./pictures.js";
import { labOf, proposalOf, reloadPicture, reloadSamples } from "./proposal.js";
import { canRedo, redo } from "./redo.js";
import { pinnedPictureVersion } from "./studio-picture-styles.js";
import { trace } from "./studio-trace.js";
import { undo, undoChange } from "./undo.js";
import { loadSpec } from "./validate.js";
import { assetReview, writeAssetManifest } from "./website-assets.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

const SPEC =
  "smithable: 0.1\napp: { name: Roofs, description: Roof repair }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n";

function project(heroes: string[], history = true) {
  const dir = mkdtempSync(join(tmpdir(), "proposal-"));
  const images = join(dir, "public/images");
  mkdirSync(images, { recursive: true });
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  const entries: VersionEntry[] = heroes.map((id) => ({
    id,
    kind: "hero",
    generated: true,
    tags: ["roof"],
    alt: `A ${id}`,
    sha256: sha256(Buffer.from(id)),
    url: `${libraryBase()}/files/${id}.webp`,
  }));
  const version: LibraryVersion = { version: "v1", entries, styles: [] };
  const first = entries.find((e) => e.id === heroes[0]) as VersionEntry;
  writeFileSync(join(images, "hero.webp"), first.id);
  writeFileSync(
    join(images, "pictures.json"),
    JSON.stringify({
      "hero.webp": { generated: true, version: "v1", entry: first.id, role: "hero" },
    }),
  );
  if (history) {
    git(dir, ["init", "-q"]);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  }
  const served: typeof fetch = async (input) =>
    new Response(String(input).split("/files/")[1]?.replace(".webp", "") ?? "");
  return { dir, images, fetchFn: pinnedPictureVersion(version, served) };
}

const quiet = () => {
  const said: string[] = [];
  return { io: { out: (t: string) => said.push(t), err: (t: string) => said.push(t) }, said };
};

test("a reload steps to the next hero as one change, and undo puts the first back", async () => {
  const p = project(["roof-a", "roof-b"]);
  try {
    const before = readFileSync(join(p.images, "hero.webp"), "utf8");
    const { io, said } = quiet();
    const code = await reloadPicture(p.dir, io, "hero.webp", { fetchFn: p.fetchFn });
    expect(code).toBe(0);
    const after = readFileSync(join(p.images, "hero.webp"), "utf8");
    expect(after).not.toBe(before);
    expect(proposalOf(p.dir).pictures[0]?.seed).toBeGreaterThan(0);
    expect(git(p.dir, ["log", "-1", "--format=%s"]).out.trim()).toBe(
      "smithable: Reload the picture hero.webp",
    );
    expect(said.join("")).toContain("Undo puts the last one back");
    expect(await undo(p.dir, io)).toBe(0);
    expect(readFileSync(join(p.images, "hero.webp"), "utf8")).toBe(before);
    expect(proposalOf(p.dir).pictures[0]?.seed).toBeUndefined();
    // Made again from the history: the library is not asked, and may be gone.
    expect(canRedo(p.dir)).toBe(true);
    expect(await redo(p.dir, io), said.join("")).toBe(0);
    expect(readFileSync(join(p.images, "hero.webp"), "utf8")).toBe(after);
    expect(proposalOf(p.dir).pictures[0]?.seed).toBeGreaterThan(0);
    expect(git(p.dir, ["status", "--porcelain"]).out).toBe("");
    expect(trace(p.dir)[0]).toMatchObject({
      description: "Reload the picture hero.webp",
      operation: { op: "reloadPicture", args: { file: "hero.webp", entry: after } },
      snapshot: false,
    });
    // And taken back once more, as any change is.
    expect(await undo(p.dir, io)).toBe(0);
    expect(readFileSync(join(p.images, "hero.webp"), "utf8")).toBe(before);
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a reload undone after a later change is made again beside it", async () => {
  const p = project(["roof-a", "roof-b"]);
  try {
    const { io, said } = quiet();
    expect(await reloadPicture(p.dir, io, "hero.webp", { fetchFn: p.fetchFn })).toBe(0);
    const reload = git(p.dir, ["rev-parse", "HEAD"]).out;
    const records = join(p.images, "pictures.json");
    const listed = JSON.parse(readFileSync(records, "utf8"));
    writeFileSync(records, JSON.stringify({ ...listed, "logo.webp": { generated: true } }));
    git(p.dir, ["commit", "-qam", "smithable: a mark"]);
    expect(await undoChange(p.dir, io, reload), said.join("")).toBe(0);
    expect(readFileSync(join(p.images, "hero.webp"), "utf8")).toBe("roof-a");
    expect(await redo(p.dir, io), said.join("")).toBe(0);
    expect(readFileSync(join(p.images, "hero.webp"), "utf8")).toBe("roof-b");
    expect(JSON.parse(readFileSync(records, "utf8"))).toEqual({
      ...listed,
      "logo.webp": { generated: true },
    });
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a project with no history yet gets its start, and the reload is still one change undo takes back (T2466)", async () => {
  const p = project(["roof-a", "roof-b"], false);
  try {
    const before = readFileSync(join(p.images, "hero.webp"), "utf8");
    const { io, said } = quiet();
    expect(await reloadPicture(p.dir, io, "hero.webp", { fetchFn: p.fetchFn })).toBe(0);
    expect(said.join("")).not.toContain("no history yet");
    expect(git(p.dir, ["log", "--format=%s"]).out.trim().split("\n")).toEqual([
      "smithable: Reload the picture hero.webp",
      "smithable: start of history",
    ]);
    expect(await undo(p.dir, io)).toBe(0);
    expect(readFileSync(join(p.images, "hero.webp"), "utf8")).toBe(before);
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a slot with one fitting picture says so and changes nothing", async () => {
  const p = project(["roof-a"]);
  try {
    const head = git(p.dir, ["rev-parse", "HEAD"]).out;
    const { io, said } = quiet();
    const code = await reloadPicture(p.dir, io, "hero.webp", { fetchFn: p.fetchFn });
    expect(code).toBe(0);
    expect(said.join("")).toContain("Only one picture in the library fits hero.webp");
    expect(git(p.dir, ["rev-parse", "HEAD"]).out).toBe(head);
    expect(proposalOf(p.dir).pictures[0]?.seed).toBeUndefined();
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a picture that is a link is not written through, and nothing changes", async () => {
  const p = project(["roof-a", "roof-b"]);
  const outside = mkdtempSync(join(tmpdir(), "outside-"));
  try {
    writeFileSync(join(outside, "kept.webp"), "kept");
    rmSync(join(p.images, "hero.webp"));
    symlinkSync(join(outside, "kept.webp"), join(p.images, "hero.webp"));
    git(p.dir, ["add", "-A"]);
    git(p.dir, ["commit", "-q", "-m", "a link"]);
    const head = git(p.dir, ["rev-parse", "HEAD"]).out;
    const { io, said } = quiet();
    expect(await reloadPicture(p.dir, io, "hero.webp", { fetchFn: p.fetchFn })).toBe(1);
    expect(said.join("")).toContain("is a link");
    expect(readFileSync(join(outside, "kept.webp"), "utf8")).toBe("kept");
    expect(git(p.dir, ["rev-parse", "HEAD"]).out).toBe(head);
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("a change committed while the library was asked stops the reload; nothing is lost", async () => {
  const p = project(["roof-a", "roof-b"]);
  try {
    let once = true;
    const meanwhile: typeof fetch = async (input, init) => {
      if (once) {
        once = false;
        writeFileSync(join(p.dir, "notes.md"), "mine");
        git(p.dir, ["add", "-A"]);
        git(p.dir, ["commit", "-q", "-m", "smithable: a change meanwhile"]);
      }
      return p.fetchFn(input, init);
    };
    const before = readFileSync(join(p.images, "hero.webp"), "utf8");
    const { io, said } = quiet();
    expect(await reloadPicture(p.dir, io, "hero.webp", { fetchFn: meanwhile })).toBe(1);
    expect(said.join("")).toContain("The project changed while this change waited");
    expect(readFileSync(join(p.images, "hero.webp"), "utf8")).toBe(before);
    expect(git(p.dir, ["log", "-1", "--format=%s"]).out.trim()).toBe(
      "smithable: a change meanwhile",
    );
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a regeneration that throws puts the tree back as it was", async () => {
  const p = project(["roof-a", "roof-b"]);
  try {
    const head = git(p.dir, ["rev-parse", "HEAD"]).out;
    const { io, said } = quiet();
    vi.mocked(generate).mockRejectedValueOnce(new Error("broken"));
    expect(await reloadPicture(p.dir, io, "hero.webp", { fetchFn: p.fetchFn })).toBe(1);
    expect(said.join("")).toContain("The change stopped halfway (broken), so it is rolled back.");
    expect(git(p.dir, ["rev-parse", "HEAD"]).out).toBe(head);
    expect(git(p.dir, ["status", "--porcelain"]).out).toBe("");
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a draft says the slots with no good match, and opens on the content view", () => {
  const p = project(["roof-a"]);
  try {
    expect(proposalOf(p.dir)).toMatchObject({ draft: false, misses: [] });
    writeDraft(p.dir, {
      version: 1,
      described: true,
      picks: [{ slot: "hero", file: "hero.webp", alt: "A roof-a", why: ["roof"] }],
      misses: { hero: false, logo: true, models: ["Job"] },
      looked: true,
      sampleData: true,
    });
    expect(proposalOf(p.dir)).toMatchObject({
      draft: true,
      misses: ["the mark", "Job's records"],
      pictures: [{ file: "hero.webp", alt: "A roof-a", why: ["roof"] }],
    });
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a file the library did not place is refused", async () => {
  const p = project(["roof-a"]);
  try {
    const { io, said } = quiet();
    expect(await reloadPicture(p.dir, io, "../secret.webp")).toBe(1);
    expect(said.join("")).toContain("not a picture the library placed");
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

function withDishes() {
  const dir = mkdtempSync(join(tmpdir(), "proposal-samples-"));
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Zinc, description: A bistro }\nmodels:\n  Dish:\n    fields: { name: string!, photo: picture }\npages:\n  dishes: { crud: Dish }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  mkdirSync(join(dir, "samples"));
  writeFileSync(
    join(dir, "samples/Dish.yml"),
    "- name: Old soup\n  photo: { file: dish-1.webp, alt: A soup photographed, generated: false }\n",
  );
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  return dir;
}

const model = (complete: Provider["complete"]): Provider => ({
  name: "fake",
  tier: "frontier",
  location: "eu",
  price: { input: 1, output: 3 },
  complete,
});

test("new sample records keep the model's pictures, say their usage and undo as one", async () => {
  const dir = withDishes();
  try {
    const before = readFileSync(join(dir, "samples/Dish.yml"), "utf8");
    const asked: string[] = [];
    const providers = [
      model(async (request) => {
        asked.push(JSON.stringify(request));
        return {
          text: JSON.stringify({ Dish: [{ name: "Fish stew" }] }),
          model: "fake",
          inputTokens: 1,
          outputTokens: 1,
        };
      }),
    ];
    const { io, said } = quiet();
    expect(await reloadSamples(dir, io, "Dish", { providers })).toBe(0);
    const after = readFileSync(join(dir, "samples/Dish.yml"), "utf8");
    expect(after).toContain("Fish stew");
    expect(after).toContain("dish-1.webp");
    // A photograph kept from the old records stays one: no badge on it.
    expect(after).toMatch(/file: dish-1\.webp\s+alt: A soup photographed\s+generated: false/);
    expect(said.join("")).toContain("tokens");
    expect(asked.join("")).toContain("A bistro");
    expect(await undo(dir, io)).toBe(0);
    expect(readFileSync(join(dir, "samples/Dish.yml"), "utf8")).toBe(before);
    expect(await redo(dir, io), said.join("")).toBe(0);
    expect(readFileSync(join(dir, "samples/Dish.yml"), "utf8")).toBe(after);
    expect(asked).toHaveLength(1);
    expect(trace(dir)[0]?.operation).toEqual({ op: "reloadSamples", args: { model: "Dish" } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("paused free building is said, and nothing changes", async () => {
  const dir = withDishes();
  try {
    const head = git(dir, ["rev-parse", "HEAD"]).out;
    const providers = [
      model(async () => {
        throw new PausedError({ reason: "day", until: "2026-12-07T00:00:00Z" });
      }),
    ];
    const { io, said } = quiet();
    expect(await reloadSamples(dir, io, "Dish", { providers })).toBe(1);
    expect(said.join("")).toContain("free building");
    expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function withChefs() {
  const dir = mkdtempSync(join(tmpdir(), "proposal-related-"));
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Zinc, description: A bistro }\nmodels:\n  Chef:\n    fields: { name: string! }\n  Dish:\n    fields: { name: string!, chef: Chef }\npages:\n  dishes: { crud: Dish }\n  chefs: { crud: Chef }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  mkdirSync(join(dir, "samples"));
  writeFileSync(join(dir, "samples/Chef.yml"), "- name: Ada\n- name: Bo\n");
  writeFileSync(
    join(dir, "samples/Dish.yml"),
    "# Kept as written\n- name: Old soup\n  chef: Bo\n- name: Old pie\n  chef: 1\n",
  );
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  return dir;
}

const answering = (answer: unknown, asked: string[] = []) => [
  model(async (request) => {
    asked.push(JSON.stringify(request));
    return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
  }),
];

test("new records of a model that names another name that model's existing records", async () => {
  const dir = withChefs();
  try {
    const asked: string[] = [];
    const providers = answering(
      {
        Dish: [
          { name: "Fish stew", chef: "Ada" },
          { name: "Tart", chef: "Nobody" },
        ],
      },
      asked,
    );
    const { io, said } = quiet();
    expect(await reloadSamples(dir, io, "Dish", { providers })).toBe(0);
    // The model is offered the chefs there are, and a name outside them is left out.
    expect(asked.join("")).toContain('"enum":["Ada","Bo"]');
    const dishes = readFileSync(join(dir, "samples/Dish.yml"), "utf8");
    expect(dishes).toContain("chef: Ada");
    expect(dishes).not.toContain("Nobody");
    expect(loadSpec(dir, io).ir, said.join("")).toBeTruthy();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("new records of a model others name move those references to the new records", async () => {
  const dir = withChefs();
  try {
    const providers = answering({ Chef: [{ name: "Cleo" }, { name: "Dan" }, { name: "Eve" }] });
    const { io, said } = quiet();
    expect(await reloadSamples(dir, io, "Chef", { providers })).toBe(0);
    const dishes = readFileSync(join(dir, "samples/Dish.yml"), "utf8");
    // The old second chef becomes the new second, the first (by number) the new first.
    expect(dishes).toBe(
      "# Kept as written\n- name: Old soup\n  chef: Dan\n- name: Old pie\n  chef: Cleo\n",
    );
    expect(loadSpec(dir, io).ir, said.join("")).toBeTruthy();
    expect(await undo(dir, io)).toBe(0);
    expect(readFileSync(join(dir, "samples/Dish.yml"), "utf8")).toContain("chef: Bo");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a chef with no title is offered by number, and a name for it is left out", async () => {
  const dir = withChefs();
  try {
    const spec = join(dir, "smithable.yml");
    writeFileSync(
      spec,
      readFileSync(spec, "utf8").replace("{ name: string! }", "{ name: string }"),
    );
    writeFileSync(join(dir, "samples/Chef.yml"), "- name: Ada\n- {}\n");
    writeFileSync(join(dir, "samples/Dish.yml"), "- name: Old soup\n  chef: 2\n");
    git(dir, ["commit", "-qam", "a chef with no name"]);
    const asked: string[] = [];
    const providers = answering(
      {
        Dish: [
          { name: "Fish stew", chef: 2 },
          { name: "Tart", chef: "Bo" },
        ],
      },
      asked,
    );
    const { io, said } = quiet();
    expect(await reloadSamples(dir, io, "Dish", { providers }), said.join("")).toBe(0);
    expect(asked.join("")).toContain('"enum":["Ada",2]');
    const dishes = readFileSync(join(dir, "samples/Dish.yml"), "utf8");
    expect(dishes).toContain("chef: 2");
    expect(dishes).not.toContain("chef: Bo\n  name: Tart");
    expect(dishes).not.toMatch(/Tart\n\s+chef/);
    expect(loadSpec(dir, io).ir, said.join("")).toBeTruthy();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Content reloads the imported library hero under its new hash, with review and undo", async () => {
  const p = project(["old"], false);
  const { io, said } = quiet();
  try {
    const bytes = (id: string) => Buffer.from(`RIFF0000WEBP${id}`);
    const entries = ["old", "second", "third"].map((id) => ({
      id,
      kind: "hero",
      generated: id === "old",
      ...(id === "old"
        ? {}
        : {
            credit: {
              author: "Example Artist",
              licence: "CC0",
              page: "https://pictures.example/coffee",
              fetched: "2026-01-01",
            },
          }),
      tags: ["coffee"],
      alt: `Coffee ${id}`,
      sha256: sha256(bytes(id)),
      url: `${libraryBase()}/files/${id}.webp`,
    }));
    const version: LibraryVersion = { version: "v1", entries, styles: [] };
    const fetchFn = pinnedPictureVersion(
      version,
      async (input) =>
        new Response(bytes(String(input).split("/files/")[1]?.replace(".webp", "") ?? "")),
    );
    const old = entries[0];
    if (!old) throw Error("missing hero");
    const file = `library/${old.sha256}.webp`;
    rmSync(join(p.images, "hero.webp"));
    mkdirSync(join(p.images, "library"));
    writeFileSync(join(p.images, file), bytes(old.id));
    writeFileSync(
      join(p.images, "pictures.json"),
      JSON.stringify({
        [file]: {
          generated: true,
          version: "v1",
          entry: old.id,
          role: "hero",
          sha256: old.sha256,
          why: ["coffee"],
        },
      }),
    );
    writeFileSync(
      join(p.dir, "smithable.content.yml"),
      `smithableContent: 0.1
pages:
  home:
    hero:
      title: Morning
      image: { src: images/${file}, alt: Coffee old, generated: true }
`,
    );
    writeAssetManifest(p.dir, [
      {
        path: `images/${file}`,
        source: { kind: "library", url: old.url },
        sha256: old.sha256,
        role: "hero",
        concept: true,
        factualPhotoReview: true,
      },
    ]);
    git(p.dir, ["init", "-q"]);
    git(p.dir, ["add", "-A"]);
    git(p.dir, ["commit", "-qm", "start"]);
    const before = assetReview(p.dir);
    expect(before.diagnostics).toEqual([]);
    expect(labOf(p.dir).pictures[0]).toMatchObject({
      file,
      place: "the landing page, at the top",
      why: ["coffee"],
    });
    expect(await reloadPicture(p.dir, io, file, { fetchFn }), said.join("")).toBe(0);
    const after = assetReview(p.dir);
    expect(after.diagnostics).toEqual([]);
    expect(after.approved).toBe(false);
    expect(after.pending).toHaveLength(1);
    expect(after.assets[0]?.source).toMatchObject({
      kind: "library",
      author: "Example Artist",
      licence: "CC0",
    });
    expect(readFileSync(join(p.images, "CREDITS.md"), "utf8")).toContain("Example Artist");
    expect(after.manifestDigest).not.toBe(before.manifestDigest);
    const next = proposalOf(p.dir).pictures[0];
    expect(next?.entry).not.toBe(old.id);
    expect(next?.file).toBe(`library/${sha256(bytes(next?.entry ?? ""))}.webp`);
    expect(after.assets[0]?.path).toBe(`images/${next?.file}`);
    expect(readFileSync(join(p.dir, "smithable.content.yml"), "utf8")).toContain(
      `Coffee ${next?.entry}`,
    );
    expect(await undo(p.dir, io)).toBe(0);
    expect(assetReview(p.dir).manifestDigest).toBe(before.manifestDigest);
    expect(proposalOf(p.dir).pictures[0]?.file).toBe(file);
    expect(await redo(p.dir, io), said.join("")).toBe(0);
    expect(assetReview(p.dir)).toEqual(after);
    expect(proposalOf(p.dir).pictures).toEqual([next]);
    expect(readFileSync(join(p.images, "CREDITS.md"), "utf8")).toContain("Example Artist");
    // Undone under a later change, the list goes back with the picture, and comes again.
    const reload = git(p.dir, ["rev-parse", "HEAD"]).out;
    writeFileSync(join(p.dir, "notes.md"), "mine");
    git(p.dir, ["add", "-A"]);
    git(p.dir, ["commit", "-qm", "smithable: a later change"]);
    expect(await undoChange(p.dir, io, reload), said.join("")).toBe(0);
    expect(assetReview(p.dir).diagnostics).toEqual([]);
    expect(assetReview(p.dir).manifestDigest).toBe(before.manifestDigest);
    expect(await redo(p.dir, io), said.join("")).toBe(0);
    expect(assetReview(p.dir)).toEqual(after);
    expect(await undoChange(p.dir, io, git(p.dir, ["rev-parse", "HEAD"]).out)).toBe(0);
    writeFileSync(join(p.images, file), "changed");
    expect(proposalOf(p.dir).pictures).toEqual([]);
    expect(await reloadPicture(p.dir, io, file, { fetchFn })).toBe(1);
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});
