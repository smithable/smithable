import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { draftSamples, type Provider } from "@smithable/ai";
import { remapSampleReferences, type SamplesIR, type SpecIR, titleField } from "@smithable/core";
import { pausedText, providersFor, usageLine } from "./ask.js";
import { missedSlots, readDraft } from "./content-draft.js";
import { generate } from "./generate.js";
import { discardChanges, ensureRepository, git, ownRepository, uncommittedRefusal } from "./git.js";
import type { Io } from "./io.js";
import { sampleFiles } from "./new.js";
import { creditsText, pictureWords, readRecords, recordsText } from "./picture-style.js";
import { addLibraryPictures, type Fetch, type PlacedPicture } from "./pictures.js";
import { ProjectBusyError, ProjectLockError, withProjectMutation } from "./project-mutation.js";
import { changeTree, writeTreeFile } from "./tree-files.js";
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
  /** The draft's slots with no good match in the library, in words. */
  misses: string[];
}

const SLOT = /^(hero|logo)\.webp$|^samples\/[a-z0-9-]+-\d+\.webp$/;

/** A path of the project, or a folder on the way to it, that is a link: a write would leave the tree. */
function linked(dir: string, path: string): boolean {
  const parts = path.split("/");
  return parts.some((_, i) =>
    lstatSync(join(dir, ...parts.slice(0, i + 1)), { throwIfNoEntry: false })?.isSymbolicLink(),
  );
}

/**
 * Just before writing, after the library or the model was waited on: the tree is still as it was
 * checked, and no file written is a link. Otherwise nothing is written, so nothing of the person's
 * is committed or discarded with the reload.
 */
function writeRefusal(dir: string, paths: string[]): string | undefined {
  const refused = uncommittedRefusal(dir, "so the reload can be undone on its own");
  if (refused) return refused;
  const link = paths.find((p) => linked(dir, p));
  return link
    ? `${link} is a link, so a reload does not write it. Nothing was changed.\n`
    : undefined;
}

const headOf = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out.trim();

/**
 * Writes one reload and commits it, under the project's change lock, so no operation, undo or
 * other reload writes between the check and the commit. The history must still be where it was
 * when the library or the model was asked, and the tree clean; otherwise nothing is written.
 */
async function oneChange(
  dir: string,
  io: Io,
  change: {
    head: string;
    paths: string[];
    write: () => void;
    description: string;
    regenerate?: (dir: string, io: Io) => Promise<number>;
  },
): Promise<boolean> {
  try {
    return await withProjectMutation(dir, async () => {
      if (headOf(dir) !== change.head) {
        io.err("The project changed while the reload was asked. Nothing was changed: try again.\n");
        return false;
      }
      const refused = writeRefusal(dir, change.paths);
      if (refused) {
        io.err(refused);
        return false;
      }
      // The tree was clean at the check: any failure from here puts it back, still under the lock.
      try {
        change.write();
        const code = await (
          change.regenerate ??
          ((d, o) => generate(d, o, { tools: true, force: false, onlyChanged: true }))
        )(dir, io);
        if (code !== 0) {
          discardChanges(dir);
          io.err("Regenerating the app failed. Nothing was changed.\n");
          return false;
        }
        const done =
          git(dir, ["add", "-A"]).ok &&
          git(dir, [
            "commit",
            "-q",
            "-m",
            `smithable: ${change.description}\n\nSmithable-Snapshot: none\n`,
          ]).ok;
        if (!done) {
          discardChanges(dir);
          io.err(`The change could not be saved in the history: ${change.description}.\n`);
        }
        return done;
      } catch (error) {
        discardChanges(dir);
        throw error;
      }
    });
  } catch (error) {
    if (error instanceof ProjectBusyError || error instanceof ProjectLockError) {
      io.err(`${error.message}\n`);
      return false;
    }
    throw error;
  }
}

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
      // A reloaded picture is another one than the draft's pick: its words are the record's.
      ...(records[file]?.seed
        ? records[file]?.alt
          ? { alt: records[file]?.alt }
          : {}
        : why.get(file)?.alt
          ? { alt: why.get(file)?.alt }
          : {}),
      why: records[file]?.seed ? (records[file]?.why ?? []) : (why.get(file)?.why ?? []),
      ...(records[file]?.entry ? { entry: records[file]?.entry } : {}),
      ...(records[file]?.seed ? { seed: records[file]?.seed } : {}),
    })),
    samples,
    misses: typeof draft === "string" ? [] : missedSlots(draft),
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
  // A project just built may have no history yet (T2466): its start is made here, as a change
  // does, so the reload is one change undo takes back.
  ensureRepository(dir);
  if (!ownRepository(dir)) {
    io.err("This project has no history yet, so a reload could not be undone.\n");
    return 1;
  }
  const refused = uncommittedRefusal(dir, "so the reload can be undone on its own");
  if (refused) {
    io.err(refused);
    return 1;
  }
  const head = headOf(dir);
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
  const images = (name: string) => `public/images/${name}`;
  const chosen = next;
  // The files that name the slot: the content (the hero, the mark), or the sample records.
  const sampleFilesNow = existsSync(join(dir, "samples"))
    ? readdirSync(join(dir, "samples"))
        .filter((f) => f.endsWith(".yml"))
        .map((f) => `samples/${f}`)
    : [];
  const named: [string, "src" | "file", string][] = file.startsWith("samples/")
    ? sampleFilesNow.map((p) => [p, "file", file.slice("samples/".length)])
    : [["smithable.content.yml", "src", `images/${file}`]];
  const updated = {
    ...records,
    [file]: {
      generated: next.generated ?? true,
      ...next.record,
      ...(next.credit ? { credit: next.credit } : {}),
      ...(next.alt ? { alt: next.alt } : {}),
      ...(next.why?.length ? { why: next.why } : {}),
      seed,
    },
  };
  const description = `Reload the picture ${file}`;
  const done = await oneChange(dir, io, {
    head,
    paths: [images(file), images("pictures.json"), images("CREDITS.md"), ...named.map((n) => n[0])],
    description,
    ...(deps.regenerate ? { regenerate: deps.regenerate } : {}),
    write: () => {
      writeTreeFile(join(dir, images(file)), chosen.bytes);
      writeTreeFile(join(dir, images("pictures.json")), recordsText(updated));
      // The last credited picture replaced: its credit goes with it.
      const credits = creditsText(updated);
      if (credits) writeTreeFile(join(dir, images("CREDITS.md")), credits);
      else if (existsSync(join(dir, images("CREDITS.md"))))
        changeTree([{ path: join(dir, images("CREDITS.md")), data: null }]);
      // Every file naming the old picture describes the new one: its words and provenance.
      const entry = { alt: chosen.alt, generated: chosen.generated ?? true };
      for (const [path, key, name] of named) {
        const words = pictureWords(join(dir, path), key, name, entry);
        if (words !== undefined) writeTreeFile(join(dir, path), words);
      }
    },
  });
  if (!done) return 1;
  io.out(`${description}: ${next.alt}. Undo puts the last one back.\n`);
  return 0;
}

/**
 * New sample records for one model, as one change undo takes back whole: the model writes them
 * under the AI policy (Ask's paused refusal and usage line), from the app's description and spec
 * only, never the content's texts, which may be a site's. The records keep the model's pictures.
 */
export async function reloadSamples(
  dir: string,
  io: Io,
  model: string,
  deps: {
    providers?: Provider[];
    regenerate?: (dir: string, io: Io) => Promise<number>;
  } = {},
): Promise<number> {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(model) || !existsSync(join(dir, "samples", `${model}.yml`))) {
    io.err(`${model} has no sample records to reload.\n`);
    return 1;
  }
  // A project just built may have no history yet (T2466): its start is made here, as a change
  // does, so the reload is one change undo takes back.
  ensureRepository(dir);
  if (!ownRepository(dir)) {
    io.err("This project has no history yet, so a reload could not be undone.\n");
    return 1;
  }
  const refused = uncommittedRefusal(dir, "so the reload can be undone on its own");
  if (refused) {
    io.err(refused);
    return 1;
  }
  const head = headOf(dir);
  const { ir, samples } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (!ir) {
    io.err("The spec does not load: fix it before reloading records.\n");
    return 1;
  }
  const providers = deps.providers ?? providersFor();
  if (!providers.length) {
    io.err("No model is allowed by the AI policy, so no records can be written.\n");
    return 1;
  }
  const drafted = await draftSamples({
    description: ir.app.description ?? ir.app.name,
    ir,
    providers,
    models: [model],
    count: 3,
    existing: Object.fromEntries(
      Object.keys(samples ?? {})
        .filter((name) => name !== model)
        .map((name) => [name, refsOf(titlesOf(ir, samples, name))]),
    ),
  });
  if (drafted.paused) {
    io.err(`${pausedText(drafted.paused)}\n`);
    return 1;
  }
  if (drafted.usage.length) io.out(`${usageLine(drafted.usage)}\n`);
  if (!drafted.samples[model]?.length) {
    io.err(`The model wrote no records for ${model}. Nothing was changed.\n`);
    return 1;
  }
  // The pictures the old records had, in their order, go to the new ones in turn.
  const pictures = (samples?.[model] ?? []).flatMap((record) =>
    Object.values(record).flatMap((value) =>
      (Array.isArray(value) ? value : [value]).flatMap((given) => {
        const v = given as unknown as {
          picture?: unknown;
          alt?: unknown;
          generated?: unknown;
        } | null;
        return v && typeof v === "object" && typeof v.picture === "string"
          ? [
              {
                file: `samples/${v.picture}`,
                alt: String(v.alt ?? ""),
                model,
                generated: v.generated === true,
              },
            ]
          : [];
      }),
    ),
  );
  const [written] = sampleFiles({ [model]: drafted.samples[model] }, ir, pictures);
  if (!written) return 1;
  // Other records that named the old ones now name the new ones in their place.
  const titleOf = titleField(ir.models.find((m) => m.name === model) as SpecIR["models"][number]);
  const others = ir.models.flatMap((m) => {
    const path = `samples/${m.name}.yml`;
    return m.name !== model && existsSync(join(dir, path))
      ? [{ path, text: readFileSync(join(dir, path), "utf8") }]
      : [];
  });
  const remapped = remapSampleReferences(
    others,
    ir,
    model,
    titlesOf(ir, samples, model),
    drafted.samples[model].map((row) => String(row[titleOf] ?? "")),
  );
  const description = `Reload the sample records of ${model}`;
  const done = await oneChange(dir, io, {
    head,
    paths: [written.path, ...remapped.map((file) => file.path)],
    description,
    ...(deps.regenerate ? { regenerate: deps.regenerate } : {}),
    write: () => {
      for (const file of [written, ...remapped]) writeTreeFile(join(dir, file.path), file.text);
    },
  });
  if (!done) return 1;
  io.out(`${description}. Undo puts the last ones back.\n`);
  return 0;
}

/** The titles of a model's sample records, in their order ("" for one without a title). */
/** Each record by its place: its title when that names it alone, else its 1-based number. */
function refsOf(titles: string[]): (string | number)[] {
  return titles.map((t, i) => (t && titles.indexOf(t) === titles.lastIndexOf(t) ? t : i + 1));
}

function titlesOf(ir: SpecIR, samples: SamplesIR | undefined, name: string): string[] {
  const owner = ir.models.find((m) => m.name === name);
  if (!owner) return [];
  const field = titleField(owner);
  return (samples?.[name] ?? []).map((record) => {
    const value = record[field];
    return typeof value === "string" ? value : "";
  });
}
