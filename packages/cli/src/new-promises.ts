// What Smith says of a first build's own promises (docs/design/first-build.md §2.11), beside the
// draft's assumptions: what the description or the app itself says is there and is not.
import {
  A_FORM,
  type Assumption,
  formFor,
  formOpen,
  photosToAdd,
  textOnlyItems,
  type Unkept,
  unkeptPromises,
} from "@smithable/ai";
import {
  humanize,
  unreachedCreates,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";

type Files = Record<string, string | undefined>;

const listed = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/**
 * What visitors may add and have no form for (the check's public-create-unreached), whatever the
 * description says: nobody would find it before a visitor did.
 */
function formsMissing(files: Files): Unkept[] {
  const { ir } = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" });
  const auth =
    ir &&
    validateAuth({ path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" }, ir).auth;
  if (!ir || !auth) return [];
  const text = files["smithable.content.yml"];
  const content = text
    ? validateContent({ path: "smithable.content.yml", text }, ir).content
    : undefined;
  // One that a record page's block keeps goes with that page, closed here: where visitors can
  // write in another form, it is no form that is missing.
  const write = formOpen({ spec: files["smithable.yml"] ?? "", auth: files["smithable.auth.yml"] });
  const missing = unreachedCreates(ir, auth).filter(
    (name) => !write || !ir.pages.some((p) => p.contact?.keep === name),
  );
  return missing.map((name) => {
    const label = content?.models[name]?.label ?? humanize(name);
    return { what: formFor(label) };
  });
}

/** Each promise the finished draft does not keep, by name, and the offer to add what can be. */
export function missingAssumption(
  files: Files,
  description: string,
  teamSendsForm = false,
): Assumption | undefined {
  const forms = formsMissing(files);
  const promised = unkeptPromises(files, description, teamSendsForm);
  // The form the words promise is one of these, which are said by name.
  const left = [...forms, ...promised.filter((u) => !forms.length || u.what !== A_FORM)];
  if (!left.length) return undefined;
  const add = left.filter((u) => !u.needs).map((u) => u.what);
  return {
    part: "app",
    question: "Is anything missing from what this app says it has?",
    chosen: `A first version without ${listed(left.map((u) => (u.needs ? `${u.what} (${u.needs})` : u.what)))}.`,
    options: add.length ? [`Add ${listed(add)}`] : [],
  };
}

/** Photos that were promised and have a place, while no example record got one. */
export function photosAssumption(
  files: Files,
  description: string,
  pictures: readonly { model?: string }[],
): Assumption | undefined {
  const empty = photosToAdd(
    files,
    description,
    new Set(pictures.flatMap((p) => (p.model ? [p.model] : []))),
  );
  return empty.length
    ? {
        part: "app",
        question: "Where are the photos?",
        chosen: `There are no photos yet in ${listed(empty)}, only a place for your own.`,
        options: [],
      }
    : undefined;
}

/** What a website's draft tells of on its pages and the app has no place for: the owner decides. */
export function textOnlyAssumption(files: Files): Assumption | undefined {
  const items = textOnlyItems(files);
  return items.length
    ? {
        part: "pages",
        question: "Do your pages tell of more than the app has?",
        chosen: `They tell of ${listed(items.map((item) => `“${item}”`))}. The app has no page for ${items.length > 1 ? "them: they are" : "it: it is"} text only.`,
        options: [],
      }
    : undefined;
}
