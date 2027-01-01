import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { draftSamples, type Provider, route } from "@smithable/ai";
import { remapSampleReferences, type SamplesIR, type SpecIR, titleField } from "@smithable/core";
import {
  applyProposal,
  goBackFirst,
  proposeFor,
  providersFor,
  unsaidLocations,
  usageLine,
} from "./ask.js";
import { missedSlots, readDraft } from "./content-draft.js";
import { changeRefusal, historyReady } from "./git.js";
import { answered, oneChange } from "./hosted-change.js";
import type { Io } from "./io.js";
import { sampleFiles } from "./new.js";
import { runFilesChange, updateTold } from "./op.js";
import type { Outcome } from "./op-flags.js";
import type { FilesPlan } from "./op-plan.js";
import { pausedText } from "./paused.js";
import { creditsText, pictureWords, readRecords, recordsText } from "./picture-style.js";
import { addLibraryPictures, type Fetch, type PlacedPicture } from "./pictures.js";
import { projectPolicy } from "./project-policy.js";
import { projectRevision } from "./project-revision.js";
import type { UpdateFirst } from "./runtime-preflight.js";
import { treeText } from "./secrets.js";
import { loadSpec } from "./validate.js";
import {
  assetReview,
  parseAssetManifest,
  WEBSITE_ASSETS,
  type WebsiteAsset,
} from "./website-assets.js";
import { libraryHero } from "./website-pictures.js";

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

const WEBSITE_PICTURE = /^library\/[a-f0-9]{64}\.(?:webp|jpg|png)$/;
function websiteHero(dir: string, file: string) {
  if (!WEBSITE_PICTURE.test(file)) return undefined;
  const review = assetReview(dir);
  if (
    review.diagnostics.length ||
    !review.assets.some(
      (a) =>
        a.path === `images/${file}` &&
        a.role === "hero" &&
        a.source.kind === "library" &&
        a.concept &&
        file.startsWith(`library/${a.sha256}.`),
    )
  )
    return undefined;
  const { ir, content } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (
    !ir?.pages.some(
      (page) =>
        page.pattern.kind === "landing" &&
        page.pattern.sections.some(
          (section) =>
            section.kind === "hero" &&
            content?.pages[page.id]?.sections?.[section.name]?.image?.src === `images/${file}`,
        ),
    )
  )
    return undefined;
  return review.assets.map(({ actualSha256: _, ...asset }) => asset);
}

/** A path of the project, or a folder on the way to it, that is a link: a write would leave the tree. */
function linked(dir: string, path: string): boolean {
  const parts = path.split("/");
  return parts.some((_, i) =>
    lstatSync(join(dir, ...parts.slice(0, i + 1)), { throwIfNoEntry: false })?.isSymbolicLink(),
  );
}

/**
 * Makes one reload through the operation layer, as a change of files alone that the history records
 * as `op`. The app must be as it was at `revision`, when the library or the model was asked. Studio
 * says the reload's own line, so the layer's are not said.
 */
function reloaded(
  dir: string,
  io: Io,
  change: {
    revision: string;
    /** Every file it may write; one that is a link by now stops it. */
    paths: string[];
    build: (dir: string) => Pick<FilesPlan, "files" | "brings">;
    description: string;
    recorded: FilesPlan["recorded"];
    update?: UpdateFirst | undefined;
  },
): Promise<number> {
  const { description, recorded } = change;
  const build = (root: string): FilesPlan | string => {
    const link = change.paths.find((path) => linked(root, path));
    if (link) return `${link} is a link, so a reload does not write it. Nothing was changed.`;
    return {
      ...change.build(root),
      filesOnly: true,
      subject: `smithable: ${description}`,
      body: "",
      description,
      recorded,
    };
  };
  return runFilesChange(
    dir,
    { out: () => {}, err: io.err },
    { op: recorded.op, build },
    {
      yes: false,
      cutOffApart: true,
      expectedRevision: change.revision,
      ...updateTold(dir, change.update),
    },
  );
}

export function proposalOf(dir: string): Proposal {
  const draft = readDraft(dir);
  const records = readRecords(dir);
  const why = new Map(typeof draft === "string" ? [] : draft.picks.map((p) => [p.file, p]));
  const files = Object.keys(records).filter(
    (f) =>
      SLOT.test(f) || (records[f]?.role === "hero" && records[f]?.entry && websiteHero(dir, f)),
  );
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
      ...(records[file]?.seed || WEBSITE_PICTURE.test(file)
        ? records[file]?.alt
          ? { alt: records[file]?.alt }
          : {}
        : why.get(file)?.alt
          ? { alt: why.get(file)?.alt }
          : {}),
      why:
        records[file]?.seed || WEBSITE_PICTURE.test(file)
          ? (records[file]?.why ?? [])
          : (why.get(file)?.why ?? []),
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
  deps: {
    fetchFn?: Fetch;
    update?: UpdateFirst;
  } = {},
): Promise<number> {
  if (!SLOT.test(file) && !WEBSITE_PICTURE.test(file)) {
    io.err(`${file} is not a picture the library placed.\n`);
    return 1;
  }
  // A project just built may have no history yet (T2466): its start is made here, as a change
  // does, so the reload is one change undo takes back.
  if (!historyReady(dir, io)) return 1;
  const back = await goBackFirst(dir, io, { outcome: deps.update?.outcome, cutOffApart: true });
  if (back !== true) return back;
  const refused = changeRefusal(dir, "so the reload can be undone on its own");
  if (refused) {
    io.err(refused);
    return 1;
  }
  const revision = projectRevision(dir);
  const records = readRecords(dir);
  const before = records[file];
  const managed = websiteHero(dir, file);
  if (!before?.entry || (WEBSITE_PICTURE.test(file) && (!managed || before.role !== "hero"))) {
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
      ...(managed
        ? {
            website: true,
            heroSubject: before.why?.join(" ") || [ir.app.name, ir.app.description].join(" "),
          }
        : {}),
      ir,
      ...(content ? { content } : {}),
      drafted: new Set(Object.keys(samples ?? {})),
      files: {},
      io: { out: () => {}, err: () => {} },
      fetchFn: deps.fetchFn ?? fetch,
      seed,
    });
    next = placed.find((p) => p.file === (managed ? "hero.webp" : file));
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
  let replacement: WebsiteAsset | undefined;
  if (managed) {
    replacement = libraryHero(chosen);
    if (
      !replacement ||
      replacement.sha256 !== chosen.record?.sha256 ||
      managed.some((a) => a.path === replacement?.path)
    ) {
      io.err("The replacement has no distinct verified library asset. Nothing was changed.\n");
      return 1;
    }
  }
  const target = replacement?.path.slice("images/".length) ?? file;
  // The files that name the slot: the content (the hero, the mark), or the sample records.
  const sampleFilesNow = existsSync(join(dir, "samples"))
    ? readdirSync(join(dir, "samples"))
        .filter((f) => f.endsWith(".yml"))
        .map((f) => `samples/${f}`)
    : [];
  const named: [string, "src" | "file", string][] = file.startsWith("samples/")
    ? sampleFilesNow.map((p) => [p, "file", file.slice("samples/".length)])
    : (managed
        ? readdirSync(dir).filter((p) => /^smithable\.content(?:\.[a-zA-Z0-9-]+)?\.ya?ml$/.test(p))
        : ["smithable.content.yml"]
      ).map((path) => [path, "src", `images/${file}`]);
  if (managed) delete records[file];
  const updated = {
    ...records,
    [target]: {
      generated: next.generated ?? true,
      ...next.record,
      ...(next.credit ? { credit: next.credit } : {}),
      ...(next.alt ? { alt: next.alt } : {}),
      ...(next.why?.length ? { why: next.why } : {}),
      seed,
    },
  };
  const description = `Reload the picture ${file}`;
  const code = await reloaded(dir, io, {
    revision,
    paths: [
      images(file),
      ...(managed ? [images(target), WEBSITE_ASSETS] : []),
      images("pictures.json"),
      images("CREDITS.md"),
      ...named.map((n) => n[0]),
    ],
    description,
    recorded: { op: "reloadPicture", args: { file, entry: next.record.entry, seed } },
    update: deps.update,
    build: (root) => {
      const files: FilesPlan["files"] = {};
      const brings: NonNullable<FilesPlan["brings"]> = [
        { path: images(target), bytes: chosen.bytes, ...(managed ? { fresh: true } : {}) },
        { path: images("pictures.json"), bytes: Buffer.from(recordsText(updated)) },
      ];
      if (managed && replacement) {
        const manifest = parseAssetManifest({
          version: 1,
          assets: [...managed.filter((a) => a.path !== `images/${file}`), replacement],
        });
        files[images(file)] = null;
        files[WEBSITE_ASSETS] = `${JSON.stringify(manifest, null, 2)}\n`;
      }
      // The last credited picture replaced: its credit goes with it.
      const credits = creditsText(updated);
      if (credits) brings.push({ path: images("CREDITS.md"), bytes: Buffer.from(credits) });
      else if (existsSync(join(root, images("CREDITS.md")))) files[images("CREDITS.md")] = null;
      // Every file naming the old picture describes the new one: its words and provenance.
      const entry = { alt: chosen.alt, generated: chosen.generated ?? true };
      for (const [path, key, name] of named) {
        const words = pictureWords(join(root, path), key, name, entry, replacement?.path);
        if (words !== undefined) files[path] = words;
      }
      return { files, brings };
    },
  });
  if (code !== 0) return code;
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
    update?: UpdateFirst;
  } = {},
): Promise<number> {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(model) || !existsSync(join(dir, "samples", `${model}.yml`))) {
    io.err(`${model} has no sample records to reload.\n`);
    return 1;
  }
  // A project just built may have no history yet (T2466): its start is made here, as a change
  // does, so the reload is one change undo takes back.
  if (!historyReady(dir, io)) return 1;
  const back = await goBackFirst(dir, io, { outcome: deps.update?.outcome, cutOffApart: true });
  if (back !== true) return back;
  const refused = changeRefusal(dir, "so the reload can be undone on its own");
  if (refused) {
    io.err(refused);
    return 1;
  }
  const revision = projectRevision(dir);
  const { ir, samples } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (!ir) {
    io.err("The spec does not load: fix it before reloading records.\n");
    return 1;
  }
  const one = oneChange("change");
  const providers = deps.providers
    ? route(deps.providers, projectPolicy(dir))
    : one.providers(providersFor(process.env, dir));
  if (!providers.length) {
    const unsaid = unsaidLocations(process.env, dir);
    io.err(
      `No model is allowed by the AI policy, so no records can be written. Check ai.policy and SMITHABLE_AI_POLICY.${unsaid ? ` ${unsaid}` : ""}\n`,
    );
    return 1;
  }
  const drafted = await answered(
    one,
    draftSamples({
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
    }),
    (answer) => !!answer.samples[model]?.length,
  );
  if (one.refunded) {
    io.err(`${pausedText({ reason: "change", fault: true, until: new Date().toISOString() })}\n`);
    return 1;
  }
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
      ? [{ path, text: treeText(join(dir, path)) }]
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
  const texts = [written, ...remapped];
  const code = await reloaded(dir, io, {
    revision,
    paths: texts.map((file) => file.path),
    description,
    recorded: { op: "reloadSamples", args: { model } },
    update: deps.update,
    build: () => ({ files: Object.fromEntries(texts.map((file) => [file.path, file.text])) }),
  });
  if (code !== 0) return code;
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

/**
 * The content lab (T2471): everything the content command proposes for this app, for an
 * administrator to try: each picture with where it is in words, the visitors' texts by page and
 * section, and a few records of each type. Its reloads are the Content tab's, and reloadTexts.
 */
export interface Lab {
  pictures: (Proposal["pictures"][number] & { place: string })[];
  texts: { page: string; section?: string; texts: Record<string, string> }[];
  samples: { model: string; records: string[] }[];
  misses: string[];
}

/** Where a placed picture is, in words: "every page, the mark", "Incident records, picture 2". */
export const placeOf = (file: string): string => {
  if (file === "logo.webp") return "every page, the mark";
  if (file === "hero.webp" || WEBSITE_PICTURE.test(file)) return "the landing page, at the top";
  const [, name, n] = /^samples\/([a-z0-9-]+)-(\d+)\.webp$/.exec(file) ?? [];
  return `${(name ?? file).replace(/-/g, " ")} records, picture ${n ?? "?"}`;
};

const strings = (value: object | undefined): Record<string, string> =>
  Object.fromEntries(
    Object.entries(value ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"),
  );

export function labOf(dir: string): Lab {
  const proposal = proposalOf(dir);
  const { ir, content, samples } = loadSpec(dir, { out: () => {}, err: () => {} });
  const texts: Lab["texts"] = Object.entries(content?.pages ?? {}).flatMap(([page, given]) => {
    const own = strings({
      title: given.title,
      subtitle: given.subtitle,
      description: given.description,
    });
    return [
      ...(Object.keys(own).length ? [{ page, texts: own }] : []),
      ...Object.entries(given.sections ?? {}).flatMap(([section, words]) => {
        const said = strings(words);
        return Object.keys(said).length ? [{ page, section, texts: said }] : [];
      }),
    ];
  });
  return {
    pictures: proposal.pictures.map((p) => ({ ...p, place: placeOf(p.file) })),
    texts,
    // A few of each type, by their titles: enough to see what the model wrote.
    samples: ir
      ? Object.keys(samples ?? {})
          .sort()
          .map((model) => ({ model, records: titlesOf(ir, samples, model).slice(0, 3) }))
      : [],
    misses: proposal.misses,
  };
}

/**
 * One page's or section's texts drafted again by the model, as one change undo takes back: Ask's
 * proposal under the AI policy, kept only when it is one setTexts on that place alone, so a
 * reload never changes anything else. The site content rules hold as for any drafted text.
 */
export async function reloadTexts(
  dir: string,
  io: Io,
  page: string,
  section: string | undefined,
  deps: { propose?: typeof proposeFor; apply?: typeof applyProposal; outcome?: Outcome } = {},
): Promise<number> {
  const asked = { outcome: deps.outcome, cutOffApart: true };
  const back = await goBackFirst(dir, io, asked);
  if (back !== true) return back;
  const place = labOf(dir).texts.find((t) => t.page === page && t.section === section);
  if (!place) {
    io.err(`${section ? `${page}, ${section}` : page} has no texts to draft again.\n`);
    return 1;
  }
  const at = section ? `pages.${page}.${section}.` : `pages.${page}.`;
  const keys = Object.keys(place.texts).map((k) => `${at}${k}`);
  const request = `Write these visitor texts again with new wording and the same meaning, as one setTexts with exactly these keys and nothing else: ${keys.join(", ")}. Now: ${JSON.stringify(place.texts)}.`;
  const quiet = { out: () => {}, err: (text: string) => io.err(text) };
  const proposal = await (deps.propose ?? proposeFor)(dir, quiet, request);
  if (!proposal) return 1;
  if (proposal.kind === "paused") {
    io.err(`${pausedText(proposal.paused)}\n`);
    return 1;
  }
  if (proposal.usage.length) io.out(`${usageLine(proposal.usage)}\n`);
  const [only] = proposal.kind === "change" ? proposal.operations : [];
  const given =
    only?.op === "setTexts" ? (only.args as { texts?: Record<string, unknown> }).texts : undefined;
  const fits =
    proposal.kind === "change" &&
    proposal.operations.length === 1 &&
    given !== undefined &&
    !("language" in (only?.args ?? {})) &&
    Object.keys(given).length > 0 &&
    Object.entries(given).every(
      ([k, v]) => keys.includes(k) && typeof v === "string" && v.trim() !== "",
    );
  if (!fits || proposal.kind !== "change") {
    io.err("The model did not write those texts again. Nothing was changed.\n");
    return 1;
  }
  const code = await (deps.apply ?? applyProposal)(dir, io, request, proposal, undefined, asked);
  if (code === 0) io.out("Texts drafted again. Undo puts the last ones back.\n");
  return code;
}
