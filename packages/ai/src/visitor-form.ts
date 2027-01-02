// The form visitors write to the owner by (T5410, T7222): one step, with no model, that puts it on a
// page they already open. A draft that lacks it gets it here, and so does an app whose owner
// presses the offer to add it. One kind of record is opened, for adding only, never for reading;
// what that record is, is told by its shape, never by its name or the words of a description.
import {
  type AuthIR,
  applyOperations,
  article,
  humanize,
  type ModelIR,
  type PageIR,
  type ProjectFiles,
  pageAccess,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  visitorWarnings,
} from "@smithable/core";
import { A_FORM, asksForm, openForm } from "./promises.js";

type Steps = Parameters<typeof applyOperations>[1];

/** What a form for one kind of record is called where it is missing, and so in the offer to add it. */
export const formFor = (label: string): string =>
  `a form where visitors can add ${article(label.toLowerCase())}`;

/** The offer of a form, alone or among other things: Smith's own words (new-promises.ts). */
const OFFER = /(?<!\p{L})a form (?:where visitors can add|for visitors to write to you)(?!\p{L})/iu;
export const offersForm = (request: string): boolean => OFFER.test(request);

/** Whether a request asks for a form that visitors send. */
export const wantsForm = (request: string): boolean => offersForm(request) || asksForm(request);

/** The files by name, as the promises are checked on. */
const byName = (files: ProjectFiles) => ({
  "smithable.yml": files.spec,
  "smithable.auth.yml": files.auth,
  "smithable.content.yml": files.content,
});

/** The page with a form that visitors can open and send, for `model` or any they write to you by. */
export const formOpen = (files: ProjectFiles, model?: string): string | undefined =>
  openForm(byName(files), model);

interface Read {
  ir: SpecIR;
  auth: AuthIR;
  faults: string[];
}

function read(files: ProjectFiles): Read | undefined {
  const { ir } = validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  );
  if (!ir || !files.auth) return undefined;
  const { auth, diagnostics } = validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir);
  return (
    auth && { ir, auth, faults: visitorWarnings(ir, auth, diagnostics).map(({ says }) => says) }
  );
}

/** Whether a record says how to reach whoever it is about. */
export const reaches = ({ fields }: ModelIR): boolean =>
  fields.some((f) => f.type.kind === "scalar" && ["email", "phone"].includes(f.type.name));

/** The references a record must have: a visitor cannot choose among other records. */
const required = ({ fields }: ModelIR) =>
  fields.filter((f) => f.type.kind === "relation" && !f.type.many && !f.formula && f.required);

/**
 * A record a visitor could write: where to answer them, room for words, and nobody's own. One that
 * takes a place or a time is a booking, which is nothing without what it books.
 */
export function isMessage(model: ModelIR): boolean {
  // One that belongs to somebody would have no owner, or whoever the visitor named.
  if (model.ownedBy || model.capacity || model.occupies) return false;
  const filled = model.fields.filter((f) => !f.byApp && !f.formula);
  const words = filled.some(
    (f) => f.type.kind === "scalar" && ["text", "markdown"].includes(f.type.name),
  );
  // One the app fills, from who is signed in, is no visitor's.
  return reaches({ ...model, fields: filled }) && words && !required(model).some((f) => f.byApp);
}

/** Whether what visitors may add became `create`, no access else changed, and no fault came of it. */
function opensOnly(was: Read, after: ProjectFiles, create: string[]): boolean {
  const is = read(after);
  if (!is) return false;
  const rest = ({ auth }: Read) =>
    JSON.stringify({ ...auth, public: { ...auth.public, create: [] } });
  return (
    rest(was) === rest(is) &&
    JSON.stringify(is.auth.public.create) === JSON.stringify(create) &&
    is.faults.every((fault) => was.faults.includes(fault))
  );
}

export interface PlacedForm {
  model: string;
  page: string;
  operations: Steps;
  files: ProjectFiles;
}

/**
 * The steps that give visitors the form. Undefined when they have one, when no record fits or more
 * than one does (which is meant is the person's to say), and when no page they open has room.
 *
 * `model`: the record the form is for, where that is said. `opens`: the person said that visitors
 * may send it; without that only a record they may add already gets its form. `draft`: nobody uses
 * the app yet, so a reference the record must have may become one that staff set later.
 */
export function visitorForm(
  files: ProjectFiles,
  { model: meant, opens, draft }: { model?: string; opens: boolean; draft?: boolean },
): PlacedForm | undefined {
  const app = read(files);
  if (!app || app.auth.signIn === "none" || formOpen(files, meant)) return undefined;
  const { ir, auth } = app;
  const fits = ir.models.filter(
    (m) =>
      (meant === undefined || m.name === meant) &&
      isMessage(m) &&
      (draft || !required(m).length) &&
      (opens || auth.public.create.includes(m.name)) &&
      !auth.public.read.includes(m.name),
  );
  const [model] = fits;
  const page = ir.pages.find(
    (p) =>
      p.pattern.kind === "landing" &&
      pageAccess(p, auth).public &&
      !p.sections.some((s) => s.kind === "contact" && s.form),
  );
  if (!model || fits.length > 1 || !page) return undefined;
  const { name } = model;
  const create = [...new Set([...auth.public.create, name])];
  const operations: Steps = [
    ...required(model).map((f) => ({
      op: "changeField",
      args: { model: name, field: f.name, type: f.type.kind === "relation" ? f.type.model : "" },
    })),
    ...(auth.public.create.includes(name) ? [] : [{ op: "setPublic", args: { create } }]),
    { op: "addSection", args: { page: page.id, section: contactOf(page), form: name } },
  ];
  const made = applyOperations(files, operations);
  if (!made.ok || !opensOnly(app, made.files, create)) return undefined;
  return { model: name, page: page.id, operations, files: made.files };
}

/** The page's contact section, whose form is missing, or the name for a new one. */
const contactOf = (page: PageIR) =>
  page.sections.find((s) => s.kind === "contact")?.name ?? "contact";

/**
 * The form an offer alone asks for (new-promises.ts), pressed or said in its own words: which
 * record it is for, where it names one. Undefined for any other request, an offer of more than the
 * form included.
 */
export function offeredForm(files: ProjectFiles, request: string): { model?: string } | undefined {
  const text = request.trim();
  let start = "Add ".length;
  if (!text.startsWith("Add ")) {
    const question = text.search(/\?\sAdd /);
    if (question < 0) return undefined;
    start = question + "? Add ".length;
  }
  const offer = text.slice(start);
  const what = offer.endsWith(".") ? offer.slice(0, -1) : offer;
  if (!offersForm(what)) return undefined;
  if (what === A_FORM) return {};
  const { ir } = validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  );
  const named = ir?.models.filter((m) => formFor(labelOf(files, ir, m.name)) === what) ?? [];
  return named.length === 1 && named[0] ? { model: named[0].name } : undefined;
}

/** What people call a kind of record: its label, else its name. */
function labelOf(files: ProjectFiles, ir: SpecIR, model: string): string {
  const { content } = files.content
    ? validateContent({ path: "smithable.content.yml", text: files.content }, ir)
    : {};
  return content?.models[model]?.label ?? humanize(model);
}
