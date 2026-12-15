import {
  applyOperation,
  type OperationArgs,
  type ProjectFiles,
  pageAccess,
  pageModels,
  sensitiveKind,
  validateAuth,
  validateSpec,
} from "@smithable/core";

export type Step = { op: string; args: OperationArgs };

/**
 * A shared app that anyone may sign up to lets every newcomer read everything (the validator's
 * open-shared-access warning). A draft that ends there is made invite-only, with a team page to
 * invite from: deterministic, said in the summary the person confirms, and undone with
 * setSignUp anyone.
 */
export function closeShared(files: ProjectFiles, done: Step[]): ProjectFiles {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  const open = validateAuth({ path: "smithable.auth.yml", text: files.auth ?? "" }, ir).diagnostics;
  if (!ir || !open.some((d) => d.code === "open-shared-access")) return files;
  let next = files;
  const steps: Step[] = [
    ...(ir.pages.some((p) => p.pattern.kind === "users") ? [] : [{ op: "addUsersPage", args: {} }]),
    { op: "setSignUp", args: { who: "invited" } },
  ];
  for (const step of steps) {
    const result = applyOperation(next, step.op, step.args);
    if (!result.ok) return files;
    next = result.files;
    done.push(step);
  }
  return next;
}

/**
 * A public landing page whose button or shortcut leads to a page visitors cannot open sends
 * them to sign-in (Johan's status page, blind round 2). When that page is a list of records
 * visitors may read anyway, it is opened to them: nothing more becomes readable than
 * `public.read` already says. A page for some roles, or of the viewer's own records, stays closed.
 */
export function openLinked(files: ProjectFiles, done: Step[]): ProjectFiles {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  const auth = ir && validateAuth({ path: "smithable.auth.yml", text: files.auth ?? "" }, ir).auth;
  if (!ir || !auth) return files;
  const open = new Set(auth.public.pages);
  const linked = ir.pages.flatMap((p) =>
    p.pattern.kind === "landing" && open.has(p.id)
      ? p.pattern.sections.flatMap((s) => [...(s.button ? [s.button] : []), ...(s.shortcuts ?? [])])
      : [],
  );
  const more = [...new Set(linked)].filter((id) => {
    const page = ir.pages.find((p) => p.id === id);
    if (!page || open.has(id) || page.mine) return false;
    if (pageAccess(page, auth).roles.length < auth.roles.length) return false;
    if (!["crud", "articles", "calendar"].includes(page.pattern.kind)) return false;
    const models = pageModels(page);
    return models.length > 0 && models.every((m) => auth.public.read.includes(m));
  });
  if (more.length === 0) return files;
  const step: Step = { op: "setPublic", args: { pages: [...auth.public.pages, ...more] } };
  const result = applyOperation(files, step.op, step.args);
  if (!result.ok) return files;
  done.push(step);
  return result.files;
}

/**
 * A hero's shortcut to a page visitors cannot open, which openLinked could not open for them
 * (its records are not public, or it is for some roles), is taken off: a visitor who taps it only
 * meets sign-in, and opening the page would be a choice about what is public. The hero's button
 * may still lead into the app: "Get started" is meant to. Deterministic, so no round with the
 * model is spent on it (two salon drafts kept such a shortcut after being told, bench of
 * 2026-10-05).
 */
export function dropClosedShortcuts(files: ProjectFiles, done: Step[]): ProjectFiles {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  const auth = ir && validateAuth({ path: "smithable.auth.yml", text: files.auth ?? "" }, ir).auth;
  if (!ir || !auth) return files;
  let next = files;
  for (const page of ir.pages) {
    if (page.pattern.kind !== "landing" || !auth.public.pages.includes(page.id)) continue;
    const all = page.pattern.sections.flatMap((s) => s.shortcuts ?? []);
    const open = all.filter((p) => auth.public.pages.includes(p));
    if (open.length === all.length) continue;
    const step: Step = { op: "setShortcuts", args: { page: page.id, pages: open } };
    const result = applyOperation(next, step.op, step.args);
    if (!result.ok) continue;
    next = result.files;
    done.push(step);
  }
  return next;
}

/** Fields an app must not hold whatever the description says: card data, passwords and keys. */
const MUST_NOT_HOLD = new Set(["card-data", "secret-field"]);

/**
 * A draft's field that looks like a payment card's number or a password is taken out again: no
 * description makes it right to store one, so this is not left to the model. A field something
 * else in the draft still needs stays, and its warning with it.
 */
export function dropForbidden(files: ProjectFiles, done: Step[]): ProjectFiles {
  let next = files;
  const read = validateSpec({ path: "smithable.yml", text: files.spec });
  for (const model of read.ir?.models ?? [])
    for (const field of model.fields) {
      const kind = sensitiveKind(field);
      if (!kind || !MUST_NOT_HOLD.has(kind)) continue;
      const step: Step = { op: "removeField", args: { model: model.name, field: field.name } };
      const result = applyOperation(next, step.op, step.args);
      if (!result.ok) continue;
      next = result.files;
      done.push(step);
    }
  return next;
}
