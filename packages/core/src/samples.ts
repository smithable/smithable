// Sample data a project gives itself: samples/<Model>.yml at the project root, beside themes/,
// a YAML list of records with the model's field names as keys. The seed uses a model's rows
// instead of generated ones (docs/spec/v0.1.md, Sample data). Data, not grammar: nothing here
// changes what the app does. References name the referenced record by its title, choices by
// value or label, pictures by a file under public/images/samples/.
import {
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  type ParsedNode,
  parseDocument,
  Scalar,
  stringify,
} from "yaml";
import type { AuthIR } from "./auth.js";
import { type ContentIR, PICTURE_KINDS, type PictureKind } from "./content.js";
import { ParseContext } from "./context.js";
import { finder } from "./csv.js";
import type { Diagnostic } from "./diagnostics.js";
import {
  type Condition,
  type FieldIR,
  isSound,
  type ModelIR,
  PICTURES_MAX,
  type SpecIR,
  storesFiles,
  titleField,
  USER_MODEL,
} from "./ir.js";
import { humanize } from "./naming.js";
import type { PersonIR } from "./people.js";
import { recordNames, type StoredRow } from "./record-name.js";
import { didYouMean } from "./suggest.js";
import { convertValue, valueFault } from "./values.js";

/** A sample picture: a file under public/images/samples/ and its description. */
export interface SamplePicture {
  picture: string;
  alt: string;
  /** Made by an AI (the image library's): the app marks it where it is shown. */
  generated?: true;
  /** What it is (picture-kinds.md §2): the badge's default follows it. */
  kind?: PictureKind;
}
/**
 * A sample record's values as the seed writes them: money in cents, a reference as the
 * referenced record's number (from 1, in its file's order), a choice as its value.
 */
export type SampleRecordValue = string | number | boolean | null | SamplePicture | SamplePicture[];
export type SamplesIR = Record<string, Record<string, SampleRecordValue>[]>;

/**
 * Where a sample record keeps the sample user it names as its owner (`owner: Maja` in the
 * file): the person's name, which the seed turns into the owner column's value. Not a field.
 */
export const SAMPLE_OWNER = "@owner";

/** The one file in samples/ that is not a model's records: the sample users, which people.ts reads. */
export const PEOPLE_FILE = "people";
/** The Ask check's questions, samples/ask.yml (ask-samples.ts), skipped here too. */
export const ASK_FILE = "ask";

export { titleField };

/**
 * The project's sample files, checked against the spec: each file a model's, each record's
 * keys its fields, each value of its field's kind, each reference to a record that exists.
 */
export function validateSamples(
  files: readonly { path: string; text: string }[],
  ir: SpecIR,
  content?: ContentIR,
  /** The sample users a record may name as its owner, and the auth file that signs them in. */
  owners?: { people: readonly PersonIR[]; auth?: Pick<AuthIR, "signIn"> },
): { samples: SamplesIR; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const parsed: { model: ModelIR; ctx: ParseContext; items: ParsedNode[] }[] = [];
  for (const file of files) {
    const counter = new LineCounter();
    const doc = parseDocument(file.text, {
      lineCounter: counter,
      keepSourceTokens: true,
      prettyErrors: false,
    });
    const ctx = new ParseContext(file.path, counter);
    ctx.yamlErrors(doc);
    const name = file.path.replace(/^.*[\\/]/, "").replace(/\.ya?ml$/, "");
    // samples/people.yml is the sample users and samples/ask.yml the Ask check's questions
    // (validatePeople, validateAsk), not records of a model.
    if (name === PEOPLE_FILE || name === ASK_FILE) continue;
    const model = ir.models.find((m) => m.name === name);
    // A file or field that names what is no longer there (renamed, removed) is stale data: said,
    // and left out, so it never blocks a change to the spec.
    if (!doc.errors.length && !model)
      ctx.warning(
        null,
        "unknown-model",
        `There is no model "${name}" for samples/${name}.yml.`,
        didYouMean(
          name,
          ir.models.map((m) => m.name),
        ) ?? "Name a sample file after its model, e.g. samples/Customer.yml.",
      );
    else if (!doc.errors.length && !isSeq(doc.contents))
      ctx.error(doc.contents, "expected-list", `samples/${name}.yml must be a list of records.`);
    else if (model && isSeq(doc.contents)) {
      // The seed leaves out a model that must refer to a person who signs in (a sample record
      // cannot name one, owner: or not), so its records are said to be left out, not seeded.
      const person = model.fields.find(
        (f) => f.required && f.type.kind === "relation" && f.type.model === USER_MODEL,
      );
      if (person && doc.contents.items.length)
        ctx.warning(
          doc.contents,
          "samples-left-out",
          `The records of samples/${name}.yml are left out of the sample data: "${person.name}" of ${model.name} is a required person who signs in, whom a sample record cannot name.`,
          `Make "${person.name}" optional to seed them.`,
        );
      parsed.push({ model, ctx, items: doc.contents.items as ParsedNode[] });
    }
    diagnostics.push(...ctx.diagnostics);
  }
  // Titles first, so a record may name one in a file read later.
  const titles = new Map<string, string[]>();
  for (const { model, items } of parsed) {
    const key = titleField(model);
    titles.set(
      model.name,
      items.map((item) => {
        const value = isMap(item) ? item.get(key) : undefined;
        return typeof value === "string" ? value : "";
      }),
    );
  }
  const find = sampleFinder(ir, content, parsed, titles);
  const samples: SamplesIR = {};
  // Where each record was written, for what is said of it once all are read.
  const at = new WeakMap<object, ParsedNode>();
  for (const { model, ctx, items } of parsed) {
    const fields = model.fields.filter(
      (f) => !f.formula && !(f.type.kind === "relation" && f.type.many),
    );
    samples[model.name] = items.flatMap((item, i) => {
      if (!isMap(item)) {
        ctx.error(
          item,
          "expected-mapping",
          `Record ${i + 1} must be a mapping of fields to values.`,
        );
        return [];
      }
      const row: Record<string, SampleRecordValue> = {};
      const title = titles.get(model.name)?.[i]?.trim().split("\n", 1)[0]?.trimEnd();
      const label = title && title.length > 60 ? `${title.slice(0, 59).trimEnd()}…` : title;
      const record = `Record ${i + 1} of ${model.name}${label ? ` ("${label}")` : ""}`;
      // A field given with a wrong value is reported as wrong, not also as missing.
      const given = new Set<string>();
      for (const pair of item.items) {
        const keyNode = pair.key as ParsedNode;
        const key = isScalar(keyNode) ? String(keyNode.value) : "";
        // `owner` names the sample user whose record it is, unless the model has a field of that
        // name that is not its owner.
        if (
          key === "owner" &&
          fields.every((f) => f.name !== "owner" || f.name === model.ownedBy)
        ) {
          const name = sampleOwner(ctx, model, pair.value as ParsedNode, i, owners);
          if (name !== undefined) {
            row[SAMPLE_OWNER] = name;
            // The seed fills the owner's field (an address, or a person), so it is not missing.
            if (model.ownedBy) given.add(model.ownedBy);
          }
          continue;
        }
        const field = fields.find((f) => f.name === key);
        if (!field) {
          ctx.warning(
            keyNode,
            "unknown-field",
            `${model.name} has no field "${key}" a sample can set.`,
            didYouMean(
              key,
              fields.map((f) => f.name),
            ) ?? `Its fields: ${fields.map((f) => f.name).join(", ")}.`,
          );
          continue;
        }
        given.add(field.name);
        const value = sampleValue(
          ctx,
          model,
          field,
          pair.value as ParsedNode,
          titles,
          find,
          content,
          row,
          record,
        );
        if (value !== undefined) row[field.name] = value;
      }
      // A number counting up is the app's to give: the seed takes the next one.
      for (const field of fields)
        if (
          field.required &&
          !field.sequence &&
          field.default === undefined &&
          !given.has(field.name)
        )
          ctx.error(
            item,
            "missing-field",
            `Record ${i + 1} of ${model.name} needs "${field.name}".`,
          );
      at.set(row, item);
      return [row];
    });
    diagnostics.push(...ctx.diagnostics.filter((d) => !diagnostics.includes(d)));
  }
  for (const { model, ctx } of parsed) {
    const before = ctx.diagnostics.length;
    if (model.capacity) withinCapacity(ctx, model, ir, samples, at);
    if (model.occupies) noOverlap(ctx, model, ir, samples, at);
    diagnostics.push(...ctx.diagnostics.slice(before));
  }
  return { samples, diagnostics };
}

/**
 * The sample records a text names, by their numbers: by the whole name as the app writes it, then
 * by the title alone, the rule its imports have (finder in csv.ts).
 */
function sampleFinder(
  ir: SpecIR,
  content: ContentIR | undefined,
  parsed: { model: ModelIR; items: ParsedNode[] }[],
  titles: ReadonlyMap<string, string[]>,
): (model: string, text: string) => number[] {
  const rows = new Map(
    parsed.map(({ model, items }) => [
      model.name,
      new Map<string | number, StoredRow>(
        items.map((item, i) => {
          const row: StoredRow = {};
          for (const field of model.fields) {
            const value: unknown = isMap(item) ? item.get(field.name) : undefined;
            const read = field.type.kind === "relation" ? { value } : undefined;
            const given = read ?? convertValue(model, field, value, content);
            if ("value" in given) row[field.name] = given.value;
          }
          return [i + 1, row];
        }),
      ),
    ]),
  );
  const finders = new Map<string, (text: string) => number[]>();
  const find = (name: string, text: string): number[] => {
    let own = finders.get(name);
    if (!own) {
      // Two models may name each other: while one's names are written, its titles stand for them.
      const known = (titles.get(name) ?? []).map((title, i) => ({ id: i + 1, name: title }));
      finders.set(name, finder(known));
      const model = ir.models.find((m) => m.name === name);
      own = model ? names.find(model) : finder(known);
      finders.set(name, own);
    }
    return own(text);
  };
  const names = recordNames(
    ir,
    content,
    (model) => rows.get(model) ?? new Map(),
    // One that several records answer to names none of them; its own record says so.
    (model, value) => {
      if (typeof value !== "string") return value;
      const found = find(model.name, value);
      return found.length === 1 ? found[0] : undefined;
    },
  );
  return find;
}

/**
 * A model with a capacity (a session's places) is seeded from its file alone, so the samples
 * never hold more records for one parent than it takes: the maximum a number, or the parent
 * sample's field (its default where the sample leaves it out). A maximum the samples cannot
 * know (a generated parent) refuses every record, as does any record past it. A record counts
 * as the app counts it: only one that meets the capacity's `where`.
 */
function withinCapacity(
  ctx: ParseContext,
  model: ModelIR,
  ir: SpecIR,
  samples: SamplesIR,
  at: WeakMap<object, ParsedNode>,
): void {
  const capacity = model.capacity;
  const per = model.fields.find((f) => f.name === capacity?.per);
  if (!capacity || per?.type.kind !== "relation") return;
  const parent = ir.models.find((m) => m.name === (per.type as { model: string }).model);
  const parentRows = parent ? samples[parent.name] : undefined;
  const maxOf = (n: number): number | undefined => {
    if (typeof capacity.max === "number") return capacity.max;
    const name = capacity.max.split(".")[1];
    const field = parent?.fields.find((f) => f.name === name);
    // A generated parent's number is made up by the seed, so only a sample parent's is known.
    const row = parentRows?.[n - 1];
    const value = row ? (row[name ?? ""] ?? field?.default) : undefined;
    return typeof value === "number" ? value : undefined;
  };
  const counts = (row: Record<string, unknown>) =>
    Object.entries(capacity.where ?? {}).every(([name, want]) => {
      const value = row[name] ?? model.fields.find((f) => f.name === name)?.default;
      return meets(value, want);
    });
  const counted = new Map<number, number>();
  (samples[model.name] ?? []).forEach((row, i) => {
    const n = row[per.name];
    if (typeof n !== "number" || !counts(row)) return;
    const max = maxOf(n);
    const taken = (counted.get(n) ?? 0) + 1;
    counted.set(n, taken);
    const node = at.get(row) ?? null;
    if (max === undefined)
      ctx.error(
        node,
        "over-capacity",
        `Record ${i + 1} of ${model.name}: how many ${humanize(model.name).toLowerCase()}s ${per.name} ${n} takes is not in the samples; give ${parent?.name ?? "it"} a samples file with ${String(capacity.max).split(".")[1] ?? "its maximum"}.`,
      );
    else if (taken > max)
      ctx.error(
        node,
        "over-capacity",
        `Record ${i + 1} of ${model.name} is one more than the ${max} ${per.name} ${n} takes.`,
      );
  });
}

/** Whether a sample's value is what a condition wants, as the app tests it: an empty yes/no is no. */
const meets = (value: unknown, want: Condition[string]) =>
  Array.isArray(want)
    ? want.includes(value as string)
    : (typeof want === "boolean" ? Boolean(value) : value) === want;

/**
 * A model that occupies a resource's time is seeded from its file alone, so no two of its sample
 * records take one resource at once, as the app refuses: each keeps the schedule's gap after it,
 * and only a record that meets `while` takes time. A length the samples cannot know (a generated
 * service) leaves that record unchecked.
 */
function noOverlap(
  ctx: ParseContext,
  model: ModelIR,
  ir: SpecIR,
  samples: SamplesIR,
  at: WeakMap<object, ParsedNode>,
): void {
  const o = model.occupies;
  const resource = model.fields.find((f) => f.name === o?.resource);
  if (!o || resource?.type.kind !== "relation") return;
  const owner = ir.models.find((m) => m.name === (resource.type as { model: string }).model);
  const gap = (owner?.schedule?.gap ?? 0) * 60_000;
  const fieldOf = (m: ModelIR | undefined, row: Record<string, unknown>, name: string) =>
    // An explicit null stays null, as the seed stores it; only a field left out takes its default.
    name in row ? row[name] : m?.fields.find((f) => f.name === name)?.default;
  const [ref, minutesField] = o.duration.split(".");
  const refField = model.fields.find((f) => f.name === ref);
  const target =
    minutesField && refField?.type.kind === "relation"
      ? ir.models.find((m) => m.name === (refField.type as { model: string }).model)
      : undefined;
  const minutesOf = (row: Record<string, unknown>): unknown => {
    if (!minutesField) return fieldOf(model, row, o.duration);
    const n = row[ref ?? ""];
    const parent = typeof n === "number" && target ? samples[target.name]?.[n - 1] : undefined;
    return parent ? fieldOf(target, parent, minutesField) : undefined;
  };
  const holds = (row: Record<string, unknown>) =>
    Object.entries(o.while ?? {}).every(([name, want]) => {
      const value = fieldOf(model, row, name);
      return meets(value, want);
    });
  // By record, so a clash names its record; a record that takes no time leaves a hole.
  const taken: ({ n: unknown; from: number; until: number } | undefined)[] = [];
  (samples[model.name] ?? []).forEach((row, i) => {
    const n = row[resource.name];
    // A wall time (values.ts wrote it with a T), compared as one: read as UTC, so no machine's own
    // clock change comes between two.
    const from = Date.parse(`${row[o.starts] ?? ""}Z`);
    const minutes = minutesOf(row);
    if (typeof n !== "number" || Number.isNaN(from) || typeof minutes !== "number" || !holds(row))
      return;
    const until = from + minutes * 60_000;
    const clash = taken.findIndex(
      (t) => t?.n === n && from < t.until + gap && until + gap > t.from,
    );
    if (clash >= 0)
      ctx.error(
        at.get(row) ?? null,
        "overlapping-time",
        `Record ${i + 1} of ${model.name} takes the time of record ${clash + 1}: one ${resource.name} cannot be in both${gap ? ` (with ${gap / 60_000} minutes between)` : ""}.`,
        `Move one of them, or give it another ${resource.name}.`,
      );
    taken[i] = { n, from, until };
  });
}

/**
 * The sample user a record names as its owner: one of samples/people.yml who signs in, in an
 * app where people do, and a model whose records someone owns.
 */
function sampleOwner(
  ctx: ParseContext,
  model: ModelIR,
  node: ParsedNode,
  i: number,
  owners: { people: readonly PersonIR[]; auth?: Pick<AuthIR, "signIn"> } | undefined,
): string | undefined {
  const record = `Record ${i + 1} of ${model.name}`;
  const value = isScalar(node) ? node.value : undefined;
  if (!owners?.auth || owners.auth.signIn === "none") {
    ctx.error(node, "invalid-owner", `${record} names an owner, but nobody signs in to this app.`);
    return undefined;
  }
  // A record owned by an address is the address's; one owned by a user or its creator, theirs.
  const people = owners.people.filter((p) => p.role !== "visitor");
  if (typeof value !== "string" || !people.some((p) => p.name === value)) {
    const visitor = owners.people.some((p) => p.name === value && p.role === "visitor");
    ctx.error(
      node,
      "invalid-owner",
      visitor
        ? `${record} is owned by ${value}, a visitor, who has no account.`
        : `${record} is owned by "${String(value)}", who is not a sample user of samples/people.yml.`,
      typeof value === "string"
        ? didYouMean(
            value,
            people.map((p) => p.name),
          )
        : undefined,
    );
    return undefined;
  }
  return value;
}

function sampleValue(
  ctx: ParseContext,
  model: ModelIR,
  field: FieldIR,
  node: ParsedNode,
  titles: Map<string, string[]>,
  find: (model: string, text: string) => number[],
  content: ContentIR | undefined,
  row: Record<string, SampleRecordValue>,
  record: string,
): SampleRecordValue | undefined {
  const value = isScalar(node) ? node.value : undefined;
  const wrong = (kind: string) => {
    ctx.error(node, "invalid-value", `${record}: "${field.name}" is ${kind}.`);
    return undefined;
  };
  if (value === null) return null;
  if (field.type.kind === "relation") {
    // The referenced record by its name or its title, or by its number among the generated ones.
    const target = field.type.model;
    if (target === "User") {
      ctx.error(
        node,
        "invalid-value",
        `${record}: "${field.name}" is a person who signs in; leave it empty in samples.`,
      );
      return undefined;
    }
    const known = titles.get(target);
    if (typeof value === "number" && Number.isInteger(value) && value > 0) {
      if (!known || value <= known.length) return value;
      ctx.error(
        node,
        "unknown-record",
        `samples/${target}.yml has ${known.length} records, not ${value}.`,
      );
      return undefined;
    }
    const found = known && typeof value === "string" ? find(target, value) : [];
    if (found.length > 1) {
      ctx.error(
        node,
        "several-records",
        `${record}: ${found.length} records of samples/${target}.yml are called "${String(value)}".`,
        `Name one by its number: ${found.join(" or ")}.`,
      );
      return undefined;
    }
    if (found.length) return found[0];
    ctx.error(
      node,
      "unknown-record",
      known
        ? `samples/${target}.yml has no record called "${String(value)}".`
        : `${target} has no samples/${target}.yml; refer to a generated ${humanize(target).toLowerCase()} by its number (1 for the first).`,
      known && typeof value === "string" ? didYouMean(value, known.filter(Boolean)) : undefined,
    );
    return undefined;
  }
  // A document or a sound is sent by someone: sample data has none, and the field starts empty.
  if (storesFiles(field)) {
    ctx.error(
      node,
      "invalid-value",
      `${record}: "${field.name}" is a ${isSound(field) ? "sound" : "document"}, which sample data does not have: leave it out.`,
    );
    return undefined;
  }
  if (field.type.kind === "scalar" && field.type.name === "picture")
    return (
      samplePicture(node, model, row) ??
      wrong("a picture: a file name under public/images/samples/, or { file, alt }")
    );
  if (field.type.kind === "scalar" && field.type.name === "pictures") {
    // Several pictures: a list of them, at most the field's maximum.
    const items = isSeq(node) ? (node.items as ParsedNode[]) : undefined;
    const pictures = items?.map((item) => samplePicture(item, model, row));
    if (!pictures || pictures.some((p) => !p))
      return wrong("a list of pictures: file names under public/images/samples/, or { file, alt }");
    if (pictures.length > (field.max ?? PICTURES_MAX))
      return wrong(`at most ${field.max ?? PICTURES_MAX} pictures`);
    return pictures as SamplePicture[];
  }
  // YAML reads +46701234501 as a number and drops its plus, or the zero a number starts with.
  if (field.type.kind === "scalar" && field.type.name === "phone" && typeof value === "number")
    ctx.warning(
      node,
      "phone-as-number",
      `${record}: "${field.name}" is written as a number, so it is kept as ${value}, without a plus or a zero at its start.`,
      `Put it in quotes: ${field.name}: ${JSON.stringify((isScalar(node) && node.source) || String(value))}.`,
    );
  const converted = convertValue(model, field, value, content);
  if (!("value" in converted)) return wrong(converted.expected);
  // What the app's own form would refuse is said, and stays: sample data that was taken before is.
  const fault = valueFault(field, converted.value);
  if (fault)
    ctx.warning(
      node,
      "invalid-value",
      `${record}: "${field.name}" ${fault}. It is seeded, but the app's form will not save it like that.`,
    );
  return converted.value;
}

/** A sample picture: a file under public/images/samples/, with a description (or the title). */
function samplePicture(
  node: ParsedNode,
  model: ModelIR,
  row: Record<string, SampleRecordValue>,
): SamplePicture | undefined {
  const title = row[titleField(model)];
  if (isScalar(node) && typeof node.value === "string")
    return {
      picture: node.value,
      alt: `A picture of ${typeof title === "string" ? title : model.name.toLowerCase()}`,
    };
  if (isMap(node)) {
    const file = node.get("file");
    const alt = node.get("alt");
    const generated: unknown = node.get("generated");
    const kind: unknown = node.get("kind");
    if (typeof file !== "string" || typeof alt !== "string") return undefined;
    if (generated !== undefined && typeof generated !== "boolean") return undefined;
    if (kind !== undefined && !(PICTURE_KINDS as readonly unknown[]).includes(kind))
      return undefined;
    return {
      picture: file,
      alt,
      ...(generated ? { generated: true } : {}),
      ...(kind ? { kind: kind as PictureKind } : {}),
    };
  }
  return undefined;
}

/**
 * Sample files fitted to an app: those drafted for it, or the starter's own where the app is
 * that starter (exampleRecords in the CLI's new-files.ts). Kept are the files of models it has,
 * each record with only the fields its model has, and without the records that do not fit (a
 * choice value that went, a required field with no value, a reference to a record that is
 * gone). What is left passes validateSamples with nothing to say. A record's owner
 * (`owner: Maja`) stays where the app signs people in and has that sample user; else the key
 * goes, and with it the whole record of a model with a capacity or that occupies time (a place
 * or a time that is nobody's would be taken in every build).
 */
export function fitSamples(
  files: readonly { path: string; text: string }[],
  ir: SpecIR,
  owners?: { people: readonly PersonIR[]; auth?: Pick<AuthIR, "signIn"> },
): { path: string; text: string }[] {
  const signsIn = Boolean(owners?.auth && owners.auth.signIn !== "none");
  const vouched = (name: unknown) =>
    signsIn && Boolean(owners?.people.some((p) => p.name === name && p.role !== "visitor"));
  let kept = files.flatMap((file) => {
    const name = file.path.replace(/^.*[\\/]/, "").replace(/\.ya?ml$/, "");
    if (name === PEOPLE_FILE || name === ASK_FILE) return [];
    const model = ir.models.find((m) => m.name === name);
    const doc = parseDocument(file.text);
    if (!model || doc.errors.length || !isSeq(doc.contents)) return [];
    const settable = new Set(
      model.fields
        .filter((f) => !f.formula && !(f.type.kind === "relation" && f.type.many))
        .map((f) => f.name),
    );
    // `owner` is the record's sample user unless the model has a field of that name that is not
    // its owner (as validateSamples reads it).
    const ownerKey = model.fields.every((f) => f.name !== "owner" || f.name === model.ownedBy);
    const records = (doc.toJS() as unknown[]).flatMap((record) => {
      if (!record || typeof record !== "object" || Array.isArray(record)) return [];
      const entries = Object.entries(record);
      const owner = ownerKey ? entries.find(([key]) => key === "owner") : undefined;
      if (owner && !vouched(owner[1]) && (model.capacity || model.occupies)) return [];
      const keep = (key: string) =>
        key === "owner" && ownerKey ? owner !== undefined && vouched(owner[1]) : settable.has(key);
      return [Object.fromEntries(entries.filter(([key]) => keep(key)))];
    });
    return [{ path: file.path, records }];
  });
  const render = (set: typeof kept) =>
    set.map((f) => ({ path: f.path, text: stringify(f.records, { lineWidth: 0 }) }));
  // A record is kept when it validates among the others; dropping one may orphan a reference
  // in another file, so go round until nothing more goes (a few rounds at most).
  for (let round = 0; round < 5; round++) {
    const next = kept.map((file) => {
      const others = render(kept.filter((f) => f.path !== file.path));
      return {
        path: file.path,
        records: file.records.filter((record) => {
          const alone = { path: file.path, text: stringify([record], { lineWidth: 0 }) };
          return validateSamples([...others, alone], ir, undefined, owners).diagnostics.every(
            (d) => d.file !== file.path,
          );
        }),
      };
    });
    const same = next.every((f, i) => f.records.length === kept[i]?.records.length);
    kept = next;
    if (same) break;
  }
  return render(kept.filter((f) => f.records.length > 0));
}

/**
 * The sample files whose records refer to `model`'s records, with those references moved from
 * the old records to the new ones by position (the old third becomes the new third, round again
 * when there are fewer): Studio's reload of one record type. Every other character of the file
 * stays as it was; a reference that named no old record is left for validation to name.
 */
export function remapSampleReferences(
  files: readonly { path: string; text: string }[],
  ir: SpecIR,
  model: string,
  oldTitles: readonly string[],
  newTitles: readonly string[],
): { path: string; text: string }[] {
  if (newTitles.length === 0) return [];
  // A reference to an old record names the new one at its place, by title when that title is
  // there and names one record only, else by its number. One that named no old record is left
  // for validation to report.
  const moved = (value: unknown): string | number | undefined => {
    const at =
      typeof value === "number" && Number.isInteger(value) && value > 0
        ? value - 1
        : typeof value === "string"
          ? oldTitles.indexOf(value)
          : -1;
    if (at < 0 || at >= oldTitles.length) return undefined;
    const to = at % newTitles.length;
    const title = newTitles[to];
    return title && newTitles.indexOf(title) === newTitles.lastIndexOf(title) ? title : to + 1;
  };
  return files.flatMap((file) => {
    const owner = ir.models.find((m) => file.path === `samples/${m.name}.yml`);
    const fields = (owner?.fields ?? []).filter(
      (f) => f.type.kind === "relation" && f.type.model === model,
    );
    if (!owner || owner.name === model || fields.length === 0) return [];
    const doc = parseDocument(file.text);
    if (!isSeq(doc.contents)) return [];
    const list = doc.contents;
    const edits: TextEdit[] = [];
    for (const item of list.items) {
      if (!isMap(item)) continue;
      for (const field of fields) {
        const node = item.get(field.name, true);
        for (const scalar of isSeq(node) ? node.items : [node]) {
          if (!isScalar(scalar)) continue;
          const next = moved(scalar.value);
          if (next === undefined || next === scalar.value) continue;
          const inFlow = Boolean(list.flow || item.flow || (isSeq(node) && node.flow));
          edits.push({ scalar, text: scalarText(next, scalar.type, inFlow) });
          scalar.value = next;
        }
      }
    }
    if (edits.length === 0) return [];
    const text = splice(file.text, edits);
    // The document written anew is the fallback: right, but its spacing and quoting are the library's.
    const kept = text !== undefined && sameRecords(text, doc);
    return [{ path: file.path, text: kept ? text : doc.toString({ lineWidth: 0 }) }];
  });
}

/** A value to replace in a YAML text, and what to write in its place. */
interface TextEdit {
  scalar: Scalar;
  text: string;
}

/** A value as YAML on one line, in the old value's quotes when it had any. */
function scalarText(value: string | number, type: Scalar["type"], inFlow: boolean): string {
  const scalar = new Scalar(value);
  scalar.type = typeof value === "string" && /[\r\n]/.test(value) ? "QUOTE_DOUBLE" : type;
  // Written in a list of one, so the library quotes what `[...]` and `{...}` need quoted.
  const list = stringify([scalar], {
    lineWidth: 0,
    doubleQuotedMinMultiLineLength: Number.POSITIVE_INFINITY,
    collectionStyle: inFlow ? "flow" : "block",
  });
  return inFlow ? list.slice("[ ".length, -" ]\n".length) : list.slice("- ".length, -"\n".length);
}

/** The text with only the edited values replaced; undefined when one is a block text (`|`, `>`). */
function splice(text: string, edits: readonly TextEdit[]): string | undefined {
  let out = text;
  // From the last to the first, so the places before an edit still hold.
  const at = ({ scalar }: TextEdit) => scalar.range?.[0] ?? 0;
  for (const edit of [...edits].sort((a, b) => at(b) - at(a))) {
    const { range, type } = edit.scalar;
    if (!range || type === "BLOCK_LITERAL" || type === "BLOCK_FOLDED") return undefined;
    out = out.slice(0, range[0]) + edit.text + out.slice(range[1]);
  }
  return out;
}

/** Whether a YAML text reads as the document's own records. */
function sameRecords(text: string, doc: ReturnType<typeof parseDocument>): boolean {
  const read = parseDocument(text);
  if (doc.errors.length > 0 || read.errors.length > 0) return false;
  try {
    return JSON.stringify(read.toJS()) === JSON.stringify(doc.toJS());
  } catch {
    return false; // a record that holds an alias to itself has no JSON
  }
}

/** Sample records as a sample file's text (samples/<Model>.yml), under a comment line. */
export function sampleFileText(records: readonly unknown[], comment: string): string {
  return `# ${comment}\n${stringify(records, { lineWidth: 0 })}`;
}
