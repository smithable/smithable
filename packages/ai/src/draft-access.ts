import {
  applyOperation,
  humanize,
  LANGUAGE_DATA,
  type OperationArgs,
  type PageIR,
  type PageSection,
  type ProjectFiles,
  pageAccess,
  pageModels,
  partSections,
  sensitiveKind,
  validateAuth,
  validateContent,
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

/**
 * No button of a public page leads a visitor to a page they cannot open: it goes to a form they can
 * send (this page's own first), and with none it is left out, a call to action with it. The way in
 * for the team is Sign in, in the top bar. Where anyone may make an account the button stays: the
 * page opens for them. Run on the finished files, as closing records closes pages (T4951). Decided
 * by who may open the page, never by a name.
 */
export function openButtons(files: ProjectFiles, done: Step[]): ProjectFiles {
  let next = files;
  const now = () => {
    const ir = validateSpec({ path: "smithable.yml", text: next.spec }).ir;
    const auth = ir && validateAuth({ path: "smithable.auth.yml", text: next.auth ?? "" }, ir).auth;
    return ir && auth ? { ir, auth } : undefined;
  };
  const apply = (op: string, args: OperationArgs): boolean => {
    const result = applyOperation(next, op, args);
    if (!result.ok) return false;
    next = result.files;
    done.push({ op, args });
    return true;
  };
  const start = now();
  if (!start || start.auth.signIn === "none" || start.auth.signIn.selfSignUp) return files;
  const { pages: open, create } = start.auth.public;
  const { content } = validateContent(
    { path: "smithable.content.yml", text: files.content ?? "" },
    start.ir,
  );
  const says = LANGUAGE_DATA[content?.language ?? "en"].contactUs;
  const shut = (id: string | undefined) => id !== undefined && !open.includes(id);
  const formOn = (page: PageIR) =>
    partSections(page).find((s) => s.kind === "contact" && s.form && create.includes(s.form))?.name;
  /** Leads a button to the form there is, or takes it away; its words were the closed page's. */
  const mend = (page: string, section: PageSection, key: "button" | "secondButton") => {
    const pages = now()?.ir.pages.filter((p) => open.includes(p.id)) ?? [];
    const own = pages.find((p) => p.id === page);
    const to = [...(own ? [own] : []), ...pages].find(formOn);
    // One button to the form is enough: a hero's second one is left out beside it.
    const beside = key === "secondButton" && own?.sections.find((s) => s.name === section.name);
    const twice =
      beside &&
      to &&
      !beside.hideButton &&
      (beside.button ?? page) === to.id &&
      beside.buttonSection === formOn(to);
    const led =
      to && !twice ? { [key]: to.id, [`${key}Section`]: formOn(to) as string } : { [key]: "none" };
    if (section.kind === "callToAction" && !to)
      return apply("removeSection", { page, section: section.name });
    const at = section.kind === "hero" ? {} : { section: section.name };
    if (!apply("setHeroButtons", { page, ...at, ...led })) return false;
    // Refused where there was no text to take away, which is as it should be.
    const text = to && !twice ? says : "";
    apply("setTexts", { texts: { [`pages.${page}.${section.name}.${key}`]: text } });
    return true;
  };
  for (const { id } of start.ir.pages.filter((p) => open.includes(p.id))) {
    const parts = () => {
      const page = now()?.ir.pages.find((p) => p.id === id);
      return page ? partSections(page) : [];
    };
    // First buttons before second ones, which are left out beside a first one to the same form.
    const moved = new Set<string>();
    const first = (section: PageSection) => {
      if (mend(id, section, "button")) moved.add(section.name);
    };
    for (const section of parts()) if (shut(section.button)) first(section);
    // A button that names no page opens where the page's others do, or the app's first page.
    const ir = now()?.ir;
    const home = ir?.navigation
      .flatMap((m) => m.pages)
      .find((p) => ir.pages.find((o) => o.id === p)?.pattern.kind !== "landing");
    if (shut(parts().find((s) => s.button && !s.buttonSection)?.button ?? home))
      for (const section of parts())
        if (
          !section.button &&
          (section.kind === "callToAction" || (section.kind === "hero" && !section.hideButton))
        )
          first(section);
    for (const section of parts()) {
      const same =
        section.buttonSection !== undefined &&
        section.secondButtonSection === section.buttonSection &&
        section.secondButton === section.button;
      if (shut(section.secondButton) || (same && moved.has(section.name)))
        mend(id, section, "secondButton");
    }
  }
  return next;
}

/**
 * A public page's button with no words of its own says "Get started", also when it opens an order
 * page or a form. Where the button names a page visitors open, or a part of one, it is given the
 * words for that: the page's title, a part's own title, else for a form "Contact us". A button that
 * names nothing leads into the app and keeps "Get started". Decided by what is opened, never by a
 * name; written to the draft's texts, so no built app changes.
 */
export function nameButtons(files: ProjectFiles, done: Step[]): ProjectFiles {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  const auth = ir && validateAuth({ path: "smithable.auth.yml", text: files.auth ?? "" }, ir).auth;
  if (!ir || !auth) return files;
  const { content } = validateContent(
    { path: "smithable.content.yml", text: files.content ?? "" },
    ir,
  );
  const open = (id: string) => auth.signIn === "none" || auth.public.pages.includes(id);
  const texts: Record<string, string> = {};
  for (const page of ir.pages) {
    if (page.pattern.kind !== "landing" || !open(page.id)) continue;
    for (const section of partSections(page)) {
      if (section.kind !== "hero" && section.kind !== "callToAction") continue;
      const to = ir.pages.find((p) => p.id === section.button);
      if (section.hideButton || !to || !open(to.id)) continue;
      if (content?.pages[page.id]?.sections?.[section.name]?.button) continue;
      const own = content?.pages[to.id];
      const part = partSections(to).find((s) => s.name === section.buttonSection);
      const partTitle = part && own?.sections?.[part.name]?.title;
      const form = part?.kind === "contact" && part.form;
      const text = !section.buttonSection
        ? (own?.title ?? humanize(to.id))
        : (partTitle ?? (form ? LANGUAGE_DATA[content?.language ?? "en"].contactUs : undefined));
      if (text) texts[`pages.${page.id}.${section.name}.button`] = text;
    }
  }
  if (Object.keys(texts).length === 0) return files;
  const result = applyOperation(files, "setTexts", { texts });
  if (!result.ok) return files;
  done.push({ op: "setTexts", args: { texts } });
  return result.files;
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
