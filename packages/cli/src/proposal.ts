import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readDraft } from "./content-draft.js";
import { generate } from "./generate.js";
import { discardChanges, git, ownRepository, uncommittedRefusal } from "./git.js";
import type { Io } from "./io.js";
import { creditsText, heroWords, readRecords, recordsText } from "./picture-style.js";
import { addLibraryPictures, type Fetch, type PlacedPicture } from "./pictures.js";
import { writeTreeFile } from "./tree-files.js";
import { loadSpec } from "./validate.js";

/**
 * What Studio's content view shows of a project's proposal (T2344): each placed picture with its
 * slot and why, and the models with sample records. The draft says why; a built app's record says
 * which library entry each file is.
 */
export interface Proposal {
  /** A draft not yet built: Studio opens on the content view. */
  draft: boolean;
  pictures: { file: string; alt?: string; why: string[]; entry?: string; seed?: number }[];
  samples: string[];
}

const SLOT = /^(hero|logo)\.webp$|^samples\/[a-z0-9-]+-\d+\.webp$/;

export function proposalOf(dir: string): Proposal {
  const draft = readDraft(dir);
  const records = readRecords(dir);
  const why = new Map(typeof draft === "string" ? [] : draft.picks.map((p) => [p.file, p]));
  const files = Object.keys(records).filter((f) => SLOT.test(f));
  const samples = existsSync(join(dir, "samples"))
    ? readdirSync(join(dir, "samples"))
        .filter((f) => /^[A-Z][A-Za-z0-9]*\.yml$/.test(f))
        .map((f) => f.slice(0, -4))
        .sort()
    : [];
  return {
    draft: typeof draft !== "string",
    pictures: files.sort().map((file) => ({
      file,
      ...(why.get(file)?.alt ? { alt: why.get(file)?.alt } : {}),
      why: why.get(file)?.why ?? [],
      ...(records[file]?.entry ? { entry: records[file]?.entry } : {}),
      ...(records[file]?.seed ? { seed: records[file]?.seed } : {}),
    })),
    samples,
  };
}

/**
 * The next picture that fits a slot, as one change undo takes back whole: its bytes, its record
 * with the reload's number (`seed`), and for the hero the content's words for it. A slot with one
 * fitting picture says so and changes nothing.
 */
export async function reloadPicture(
  dir: string,
  io: Io,
  file: string,
  deps: { fetchFn?: Fetch; regenerate?: (dir: string, io: Io) => Promise<number> } = {},
): Promise<number> {
  if (!SLOT.test(file)) {
    io.err(`${file} is not a picture the library placed.\n`);
    return 1;
  }
  if (!ownRepository(dir)) {
    io.err("This project has no history yet, so a reload could not be undone.\n");
    return 1;
  }
  const refused = uncommittedRefusal(dir, "so the reload can be undone on its own");
  if (refused) {
    io.err(refused);
    return 1;
  }
  const records = readRecords(dir);
  const before = records[file];
  if (!before?.entry) {
    io.err(`${file} has no library record, so there is nothing to step from.\n`);
    return 1;
  }
  const { ir, content, samples } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (!ir) {
    io.err("The spec does not load: fix it before reloading a picture.\n");
    return 1;
  }
  // The build may have picked from other words (the person's description): step on until the
  // entry is another one, a few times at most, so one fitting picture is said and not looped on.
  let seed = before.seed ?? 0;
  let next: PlacedPicture | undefined;
  for (let tries = 0; tries < 8; tries++) {
    seed += 1;
    const placed = await addLibraryPictures({
      description: ir.app.description ?? ir.app.name,
      ir,
      ...(content ? { content } : {}),
      drafted: new Set(Object.keys(samples ?? {})),
      files: {},
      io: { out: () => {}, err: () => {} },
      fetchFn: deps.fetchFn ?? fetch,
      seed,
    });
    next = placed.find((p) => p.file === file);
    if (!next?.record?.entry || next.record.entry !== before.entry) break;
  }
  if (!next?.record?.entry) {
    io.err(`No other picture could be fetched for ${file}.\n`);
    return 1;
  }
  if (next.record.entry === before.entry) {
    io.out(`Only one picture in the library fits ${file}: it stays.\n`);
    return 0;
  }
  const path = join(dir, "public", "images", file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, next.bytes);
  const updated = {
    ...records,
    [file]: {
      generated: next.generated ?? true,
      ...next.record,
      ...(next.credit ? { credit: next.credit } : {}),
      seed,
    },
  };
  writeFileSync(join(dir, "public", "images", "pictures.json"), recordsText(updated));
  const credits = creditsText(updated);
  if (credits) writeFileSync(join(dir, "public", "images", "CREDITS.md"), credits);
  if (file === "hero.webp") {
    const words = heroWords(dir, { alt: next.alt, generated: next.generated ?? true });
    if (words !== undefined) writeTreeFile(join(dir, "smithable.content.yml"), words);
  }
  const code = await (
    deps.regenerate ?? ((d, o) => generate(d, o, { tools: true, force: false, onlyChanged: true }))
  )(dir, io);
  if (code !== 0) {
    discardChanges(dir);
    io.err("Regenerating the app failed. Nothing was changed.\n");
    return 1;
  }
  git(dir, ["add", "-A"]);
  const description = `Reload the picture ${file}`;
  git(dir, ["commit", "-q", "-m", `smithable: ${description}\n\nSmithable-Snapshot: none\n`]);
  io.out(`${description}: ${next.alt}. Undo puts the last one back.\n`);
  return 0;
}
