import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { git } from "./git.js";
import { type LibraryVersion, sha256, type VersionEntry } from "./picture-style.js";
import { libraryBase } from "./pictures.js";
import { proposalOf, reloadPicture } from "./proposal.js";
import { pinnedPictureVersion } from "./studio-picture-styles.js";
import { undo } from "./undo.js";

const SPEC =
  "smithable: 0.1\napp: { name: Roofs, description: Roof repair }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n";

function project(heroes: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "proposal-"));
  const images = join(dir, "public/images");
  mkdirSync(images, { recursive: true });
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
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
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  const served: typeof fetch = async (input) =>
    new Response(String(input).split("/files/")[1]?.replace(".webp", "") ?? "");
  return { dir, images, fetchFn: pinnedPictureVersion(version, served) };
}

const quiet = () => {
  const said: string[] = [];
  return { io: { out: (t: string) => said.push(t), err: (t: string) => said.push(t) }, said };
};
const regenerate = async () => 0;

test("a reload steps to the next hero as one change, and undo puts the first back", async () => {
  const p = project(["roof-a", "roof-b"]);
  try {
    const before = readFileSync(join(p.images, "hero.webp"), "utf8");
    const { io, said } = quiet();
    const code = await reloadPicture(p.dir, io, "hero.webp", { fetchFn: p.fetchFn, regenerate });
    expect(code).toBe(0);
    const after = readFileSync(join(p.images, "hero.webp"), "utf8");
    expect(after).not.toBe(before);
    expect(proposalOf(p.dir).pictures[0]?.seed).toBeGreaterThan(0);
    expect(git(p.dir, ["log", "-1", "--format=%s"]).out.trim()).toBe(
      "smithable: Reload the picture hero.webp",
    );
    expect(said.join("")).toContain("Undo puts the last one back");
    expect(undo(p.dir, io)).toBe(0);
    expect(readFileSync(join(p.images, "hero.webp"), "utf8")).toBe(before);
    expect(proposalOf(p.dir).pictures[0]?.seed).toBeUndefined();
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a slot with one fitting picture says so and changes nothing", async () => {
  const p = project(["roof-a"]);
  try {
    const head = git(p.dir, ["rev-parse", "HEAD"]).out;
    const { io, said } = quiet();
    const code = await reloadPicture(p.dir, io, "hero.webp", { fetchFn: p.fetchFn, regenerate });
    expect(code).toBe(0);
    expect(said.join("")).toContain("Only one picture in the library fits hero.webp");
    expect(git(p.dir, ["rev-parse", "HEAD"]).out).toBe(head);
    expect(proposalOf(p.dir).pictures[0]?.seed).toBeUndefined();
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});

test("a file the library did not place is refused", async () => {
  const p = project(["roof-a"]);
  try {
    const { io, said } = quiet();
    expect(await reloadPicture(p.dir, io, "../secret.webp", { regenerate })).toBe(1);
    expect(said.join("")).toContain("not a picture the library placed");
  } finally {
    rmSync(p.dir, { recursive: true, force: true });
  }
});
