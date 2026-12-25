// The form an owner said visitors may send (T5410): our own question on what people see without
// signing in was answered with a form, the description asks for one, and the draft gave none. One
// kind of record is opened, for adding only, with its form on a page visitors already open. The
// answer alone decides it, never the words of a description, and what the record is, its shape.
import { A_FORM, type Assumption, unkeptPromises, visitorsMaySend } from "@smithable/ai";
import {
  type AuthIR,
  applyOperations,
  article,
  humanize,
  type ModelIR,
  type PageIR,
  pageAccess,
  type SpecIR,
  validateAuth,
  validateSpec,
  visitorWarnings,
} from "@smithable/core";

type Files = Record<string, string>;
type Steps = Parameters<typeof applyOperations>[1];

/** A record a visitor could write: where to answer them, room for words, nobody to pick, and nobody's own. */
function isMessage({ fields, ownedBy }: ModelIR): boolean {
  // One that belongs to somebody would have no owner, or whoever the visitor named.
  if (ownedBy) return false;
  const filled = fields.filter((f) => !f.byApp && !f.formula);
  const has = (...types: string[]) =>
    filled.some((f) => f.type.kind === "scalar" && types.includes(f.type.name));
  // A reference that must be filled, by the visitor or from who is signed in, is no visitor's.
  const refers = fields.some((f) => f.type.kind === "relation" && !f.type.many && f.required);
  return has("email", "phone") && has("text", "markdown") && !refers;
}

function read(files: Files): { ir: SpecIR; auth: AuthIR; faults: string[] } | undefined {
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  const text = files["smithable.auth.yml"];
  if (!ir || !text) return undefined;
  const { auth, diagnostics } = validateAuth({ path: "smithable.auth.yml", text }, ir);
  return (
    auth && { ir, auth, faults: visitorWarnings(ir, auth, diagnostics).map(({ says }) => says) }
  );
}

/** The steps that put `model`'s form on the page, in the place of a contact section without one. */
function placing(page: PageIR, model: string): Steps {
  const at = page.sections.findIndex((s) => s.kind === "contact");
  const section = at < 0 ? "contact" : (page.sections[at]?.name ?? "contact");
  const next = at < 0 ? undefined : page.sections[at + 1]?.name;
  const args = {
    page: page.id,
    section,
    kind: "contact",
    form: model,
    ...(next ? { before: next } : {}),
  };
  return [
    ...(at < 0 ? [] : [{ op: "removeSection", args: { page: page.id, section } }]),
    { op: "addSection", args },
  ];
}

export function formAsAnswered(
  files: Files,
  given: string,
): { files: Files; assumption?: Assumption } {
  if (!visitorsMaySend(given)) return { files };
  const app = read(files);
  if (!app || app.auth.signIn === "none") return { files };
  if (!unkeptPromises(files, given).some((u) => u.what === A_FORM)) return { files };
  const { ir, auth } = app;
  const fits = ir.models.filter((m) => isMessage(m) && !auth.public.read.includes(m.name));
  const [model] = fits;
  const page = ir.pages.find(
    (p) =>
      p.pattern.kind === "landing" &&
      pageAccess(p, auth).public &&
      !p.sections.some((s) => s.kind === "contact" && s.form),
  );
  // Which of two is meant is the person's to say.
  if (!model || fits.length > 1 || !page) return { files };
  const { name } = model;
  const create = [...new Set([...auth.public.create, name])];
  const steps: Steps = [{ op: "setPublic", args: { create } }, ...placing(page, name)];
  // Visitors cannot choose among other records: a reference that may stay empty goes, where the
  // form cannot be with it.
  const links = model.fields
    .filter((f) => f.type.kind === "relation" && !f.type.many)
    .map((f) => ({ op: "removeField", args: { model: name, field: f.name } }));
  const project = {
    spec: files["smithable.yml"] ?? "",
    auth: files["smithable.auth.yml"],
    content: files["smithable.content.yml"],
    ux: files["smithable.ux.yml"],
  };
  for (const first of links.length ? [[], links] : [[]]) {
    const base = first.length ? applyOperations(project, first) : { ok: true, files: project };
    if (!base.ok) continue;
    const result = applyOperations(base.files, steps);
    if (!result.ok) continue;
    const { spec, auth: access, ux } = result.files;
    // A section's own texts go with it: they stay as they were, for the one in its place.
    const { content } = base.files;
    const made: Files = {
      ...files,
      "smithable.yml": spec,
      ...(access !== undefined ? { "smithable.auth.yml": access } : {}),
      ...(content !== undefined ? { "smithable.content.yml": content } : {}),
      ...(ux !== undefined ? { "smithable.ux.yml": ux } : {}),
    };
    if (!opensOnly(files, made, create)) continue;
    const label = humanize(name).toLowerCase();
    return {
      files: made,
      assumption: {
        part: "visitors",
        question: "What may visitors send without signing in?",
        chosen: `The form on the ${humanize(page.id).toLowerCase()} page, as you answered: it adds ${article(label)}, which visitors cannot read. To close it: Who can, under No code.`,
        options: ["Nothing: close the form"],
      },
    };
  }
  return { files };
}

/** Whether what visitors may add became `create`, no access else changed, and no fault came of it. */
function opensOnly(before: Files, after: Files, create: string[]): boolean {
  const [was, is] = [read(before), read(after)];
  if (!was || !is) return false;
  const rest = ({ auth }: { auth: AuthIR }) =>
    JSON.stringify({ ...auth, public: { ...auth.public, create: [] } });
  return (
    rest(was) === rest(is) &&
    JSON.stringify(is.auth.public.create) === JSON.stringify(create) &&
    is.faults.every((fault) => was.faults.includes(fault))
  );
}
