import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { marksExplained, payLinksExplained } from "@smithable/adapter-tanstack";
import {
  ASK_FILE,
  type AskIR,
  type AuthIR,
  actionAccess,
  BUSINESS_TEXTS,
  type ContentIR,
  cardCover,
  cutoutFindings,
  type Diagnostic,
  DUE_WITHIN,
  deadlineText,
  formatDiagnostic,
  formatsOf,
  hasErrors,
  humanize,
  importOffer,
  initialsOf,
  KEPT_PATH,
  LANGUAGES,
  type ListReadIR,
  modelAccess,
  orderOnly,
  PEOPLE_FILE,
  type PersonIR,
  pageModel,
  parseTheme,
  paymentsProviderNote,
  plural,
  privacyCheck,
  type READ_KEYS,
  recordPicture,
  recordSummary,
  resolveLook,
  SAMPLE_OWNER,
  type SamplesIR,
  type SpecIR,
  type SpecPlugin,
  sectionImages,
  siteMenus,
  stagePage,
  type ThemeIR,
  threadBindings,
  titleField,
  translationPath,
  type UniqueScope,
  type UxIR,
  uniqueScope,
  validateAsk,
  validateAuth,
  validateContent,
  validateContext,
  validateKept,
  validatePeople,
  validateSamples,
  validateSpec,
  validateUx,
  WINDOW_KEY,
  weekBy,
  windowWords,
  withBusiness,
  writeExplicit,
} from "@smithable/core";
import { customDiagnostics } from "./custom-code.js";
import { readFilm, sizeProblems } from "./film-check.js";
import { hostedLevel, levelWarnings } from "./hosted-level.js";
import type { Io } from "./io.js";
import { mediaFindings } from "./media-cache.js";
import { INK_WASH_GREYSCALE_CUTOFF, inkWashTreatment } from "./picture-recolour.js";
import { badgeExplained, OWN_PICTURE, readRecords, sha256 } from "./picture-style.js";
import { loadPlugins } from "./plugins.js";
import { contextFacts, reviewsFor } from "./privacy-review.js";
import { readTreeOrNone, readTreeText, treeText } from "./secrets.js";

/**
 * Reads and validates the spec with its companions: smithable.auth.yml (required) and,
 * when present, smithable.content.yml. Prints diagnostics; returns the IR only when
 * everything is valid.
 */
export function loadSpec(
  target: string,
  io: Io,
  /** Plugins to load besides the declared ones, e.g. one being written. */
  extraPlugins: string[] = [],
  /** When given, every finding is collected here as well (`validate --json`). */
  found?: Diagnostic[],
): {
  ir?: SpecIR;
  auth?: AuthIR;
  content?: ContentIR;
  ux?: UxIR;
  /** The project's own themes (themes/<name>.yml). */
  themes?: ThemeIR[];
  /** The project's sample records (samples/<Model>.yml). */
  samples?: SamplesIR;
  /** The project's sample users (samples/people.yml). */
  people?: PersonIR[];
  /** The Ask check's questions, samples/ask.yml, when the project has them. */
  asks?: AskIR[];
  plugins?: SpecPlugin[];
  path: string;
} {
  const path = isDirectory(target) ? join(target, "smithable.yml") : target;
  let text: string;
  try {
    text = readText(path);
  } catch {
    io.err(`No spec found at ${path}.\n`);
    return { path };
  }
  // Problems only: a note (advice the app is fine without, docs/design/advice.md) is printed by
  // `smithable validate` alone, from `found`, never by every command that loads the spec.
  const print = (diagnostics: Diagnostic[]) => {
    found?.push(...diagnostics);
    for (const d of diagnostics) if (d.severity !== "note") io.err(`${formatDiagnostic(d)}\n`);
  };
  const failed = (file: string, diagnostics: Diagnostic[]) => {
    const errors = diagnostics.filter((d) => d.severity === "error").length;
    io.err(`\n${errors} ${errors === 1 ? "error" : "errors"} in ${file}.\n`);
    return { path };
  };

  const authPath = join(dirname(path), "smithable.auth.yml");
  if (!existsSync(authPath)) {
    io.err(
      `${authPath} is missing. Every project has one; for an app without sign-in it contains:\n\n  smithableAuth: 0.1\n  signIn: none\n`,
    );
    return { path };
  }
  const authFile = { path: authPath, text: readText(authPath) };
  // The roles are needed to check smithable.yml; the full check of the auth file needs its IR.
  const roles = validateAuth(authFile).auth?.roles.map((r) => r.name);
  let plugins: SpecPlugin[];
  try {
    plugins = loadPlugins(dirname(path), extraPlugins);
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return { path };
  }
  const { ir, diagnostics } = validateSpec(
    { path, text },
    { ...(roles ? { roles } : {}), plugins },
  );
  print(diagnostics);
  if (!ir || hasErrors(diagnostics)) return failed(path, diagnostics);
  const authResult = validateAuth(authFile, ir);
  print(authResult.diagnostics);
  if (!authResult.auth) return failed(authPath, authResult.diagnostics);
  const auth = authResult.auth;
  // On the hosted service at Strict: a sign-in provider the level does not allow.
  print(levelWarnings(hostedLevel(), auth, authFile));

  // The optional companions: visible text and presentation.
  let content: ContentIR | undefined;
  const contentPath = join(dirname(path), "smithable.content.yml");
  if (existsSync(contentPath)) {
    const result = validateContent(
      { path: contentPath, text: readText(contentPath) },
      ir,
      undefined,
      auth,
    );
    print(result.diagnostics);
    if (!result.content) return failed(contentPath, result.diagnostics);
    content = result.content;
    // Each other language's texts (docs/design/languages.md §2), against the content file.
    for (const language of content.languages ?? []) {
      const file = join(dirname(path), translationPath(language));
      if (!existsSync(file)) {
        io.err(
          `${file} is missing: the app is in ${language} ("languages"), and its texts show in the app's own language. smithable op addLanguage ${language} writes it.\n`,
        );
        continue;
      }
      const read = validateContent(
        { path: file, text: readText(file) },
        ir,
        { of: content, language },
        auth,
      );
      print(read.diagnostics);
      if (!read.content) return failed(file, read.diagnostics);
      content.translations = { ...content.translations, [language]: read.content };
    }
  }
  // The project's own themes, which the ux file's preset may name.
  const themes: ThemeIR[] = [];
  for (const file of projectThemeFiles(dirname(path))) {
    const result = parseTheme({ path: file, text: readText(file) });
    print(result.diagnostics);
    if (!result.theme) return failed(file, result.diagnostics);
    themes.push(result.theme);
  }
  let ux: UxIR | undefined;
  const uxPath = join(dirname(path), "smithable.ux.yml");
  if (existsSync(uxPath)) {
    const result = validateUx(
      { path: uxPath, text: readText(uxPath) },
      ir,
      themes,
      auth,
      sectionImages(content),
    );
    print(result.diagnostics);
    if (!result.ux) return failed(uxPath, result.diagnostics);
    ux = result.ux;
  }
  // A licensed cut-out stands only in a split hero's own picture, which the two files say together.
  const placed = cutoutFindings(ir, content, ux, contentPath);
  if (placed.length) {
    print(placed);
    return failed(contentPath, placed);
  }
  const sampleFiles = projectFiles(dirname(path), "samples");
  // The sample users, people of the sample data who act in a development build.
  let people: PersonIR[] | undefined;
  const peopleFile = sampleFiles.find(
    (file) => file.replace(/^.*[\\/]/, "").replace(/\.ya?ml$/, "") === PEOPLE_FILE,
  );
  if (peopleFile) {
    const result = validatePeople({ path: peopleFile, text: readText(peopleFile) }, auth);
    print(result.diagnostics);
    if (result.diagnostics.some((d) => d.severity === "error"))
      return failed(peopleFile, result.diagnostics);
    people = result.people;
  }
  // The project's sample records, seeded instead of generated ones.
  let samples: SamplesIR | undefined;
  if (sampleFiles.length) {
    const result = validateSamples(
      sampleFiles.map((file) => ({ path: file, text: readText(file) })),
      ir,
      content,
      // A record may name a sample user as its owner.
      { people: people ?? [], auth },
    );
    print(result.diagnostics);
    const bad = result.diagnostics.find((d) => d.severity === "error");
    if (bad) return failed(join(dirname(path), "samples"), result.diagnostics);
    samples = result.samples;
  }
  // The Ask check's questions (docs/design/ask-words.md §4): stale names are warnings, said here.
  let asks: AskIR[] | undefined;
  const askFile = sampleFiles.find(
    (file) => file.replace(/^.*[\\/]/, "").replace(/\.ya?ml$/, "") === ASK_FILE,
  );
  if (askFile) {
    const result = validateAsk({ path: askFile, text: readText(askFile) }, ir, auth);
    print(result.diagnostics);
    if (result.diagnostics.some((d) => d.severity === "error"))
      return failed(askFile, result.diagnostics);
    asks = result.asks;
  }
  const contextPath = join(dirname(path), "smithable.context.yml");
  if (existsSync(contextPath)) {
    const problems = validateContext({
      path: contextPath,
      text: readText(contextPath),
    });
    print(problems);
    if (hasErrors(problems)) return failed(contextPath, problems);
  }
  // The rules the owner keeps checked: what one needs and the app lacks is a warning.
  const keptPath = join(dirname(path), KEPT_PATH);
  if (existsSync(keptPath)) {
    const problems = validateKept(
      { path: keptPath, text: readText(keptPath) },
      { ir, auth },
    ).diagnostics;
    print(problems);
    if (hasErrors(problems)) return failed(keptPath, problems);
  }
  // A note, not a failure: payments work with fake until a release (payments.md §3.5).
  const providerNote = paymentsProviderNote(ir, {
    path: contextPath,
    text: existsSync(contextPath) ? readText(contextPath) : undefined,
  });
  if (providerNote) print([providerNote]);
  return {
    ir,
    auth,
    path,
    plugins,
    ...(content ? { content } : {}),
    ...(ux ? { ux } : {}),
    ...(themes.length ? { themes } : {}),
    ...(samples ? { samples } : {}),
    ...(people ? { people } : {}),
    ...(asks ? { asks } : {}),
  };
}

/** The project's language files' texts, by language (smithable.content.<language>.yml). */
/**
 * A spec file's text, read as the project's own file where a project user is set (secrets.ts
 * readTreeText): what is parsed here reaches Studio's page. As readFileSync when it is not there.
 */
const readText = treeText;

export function projectTranslations(dir: string): Record<string, string> {
  return Object.fromEntries(
    LANGUAGES.flatMap((language) => {
      const file = join(dir, translationPath(language));
      // Shown whole in Studio: read as the project's own file (secrets.ts readTreeText).
      const text = readTreeText(file);
      return text === undefined ? [] : [[language, text]];
    }),
  );
}

/** The project's themes that parse, for operations; problems are reported by `loadSpec`. */
export function projectThemes(dir: string): ThemeIR[] {
  return projectThemeFiles(dir).flatMap((file) => {
    const theme = parseTheme({ path: file, text: readText(file) }).theme;
    return theme ? [theme] : [];
  });
}

/** The theme files of a project: themes/<name>.yml, in name order. */
export function projectThemeFiles(dir: string): string[] {
  return projectFiles(dir, "themes");
}

/** The YAML files in a project folder (themes/, samples/), in name order. */
function projectFiles(dir: string, name: string): string[] {
  const folder = join(dir, name);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return [];
  return readdirSync(folder)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => join(folder, f));
}

/**
 * `smithable validate [path]`: a directory containing smithable.yml, or the file itself. The MCP
 * tool smithable_validate is this too, so an agent is told what a person is.
 */
export function validate(
  target: string,
  io: Io,
  extraPlugins: string[] = [],
  json = false,
  explain = false,
  write = false,
): number {
  if (json) {
    // For a program: every finding with its code, file and place, and whether the project is
    // valid. Nothing else is printed, so the output is one JSON document.
    const found: Diagnostic[] = [];
    const { ir, path, auth, content, ux } = loadSpec(
      target,
      { ...io, err: () => {} },
      extraPlugins,
      found,
    );
    const films = ir && path ? filmFindings(dirname(path), content) : [];
    if (ir && path)
      found.push(
        ...privacyFindings(path, ir, auth, content, ux),
        ...mediaFindings(dirname(path)),
        ...(auth ? customDiagnostics(dirname(path), { ir, auth, content, ux }) : []),
        ...films,
      );
    const valid = Boolean(ir) && films.length === 0;
    io.out(`${JSON.stringify({ valid, diagnostics: found }, null, 2)}\n`);
    return valid ? 0 : 1;
  }
  const found: Diagnostic[] = [];
  const { ir, path, auth, ux, themes, content, samples } = loadSpec(
    target,
    io,
    extraPlugins,
    found,
  );
  if (!ir) return 1;
  // Warnings after loading, from validate alone: the privacy page's completeness and review.
  for (const d of privacyFindings(path, ir, auth, content, ux)) io.err(`${formatDiagnostic(d)}\n`);
  // A stored picture whose files are not here shows its frame (media-storage.md §3): a warning.
  for (const d of mediaFindings(dirname(path))) io.err(`${formatDiagnostic(d)}\n`);
  // The app's own code outside the approved surface (custom-code-surface.md §4): a warning.
  if (auth)
    for (const d of customDiagnostics(dirname(path), { ir, auth, content, ux }))
      io.err(`${formatDiagnostic(d)}\n`);
  // A film's bytes, read as Studio reads them at upload (section-film.md §2): one placed by hand
  // that breaks a rule fails the check.
  const films = filmFindings(dirname(path), content);
  for (const d of films) io.err(`${formatDiagnostic(d)}\n`);
  if (films.length) return 1;
  io.out(
    `${path} is valid: ${count(ir.models.length, "model")}, ${count(ir.pages.length, "page")}.\n`,
  );
  // --write: what the rules settled, written into the spec, so it says it all and no later
  // change of its shape moves anything (docs/design/inference.md §4); then --explain reads the spec as written..
  let shown = { ir, auth, ux, themes };
  if (write) {
    const specPath = isDirectory(target) ? join(target, "smithable.yml") : target;
    const result = writeExplicit(readText(specPath), ir, auth, ux);
    if (result.written.length) {
      writeFileSync(specPath, result.text);
      io.out(`\nWritten into ${specPath}:\n${result.written.map((w) => `  ${w}\n`).join("")}`);
      const again = loadSpec(target, { ...io, err: () => {} }, extraPlugins);
      if (again.ir) shown = { ir: again.ir, auth: again.auth, ux: again.ux, themes: again.themes };
    } else io.out("\nNothing was left to the rules; the spec says it all.\n");
  }
  if (explain && shown.auth) {
    io.out(
      `\n${explainSpec(shown.ir, shown.auth, shown.ux, content?.language, content?.initials)}`,
    );
    for (const line of businessExplained(shown.ir, content)) io.out(`${line}\n`);
    for (const line of payLinksExplained(shown.ir, content)) io.out(`${line}\n`);
    for (const line of marksExplained(shown.ir)) io.out(`${line}\n`);
    for (const line of sampleOwnersExplained(shown.ir, samples)) io.out(`${line}\n`);
    io.out(
      `${badgeExplained(isDirectory(target) ? target : dirname(target), shown.ux?.aiBadge)}\n`,
    );
    if (shown.ux?.pictures?.style === "ink-wash") {
      const { primary, chromaText, rule, treatment } = inkWashTreatment(
        resolveLook(shown.ux, shown.themes).tokens.light.primary,
      );
      io.out(
        `Ink wash theme rule: ${treatment} (${rule}). Light primary ${primary}, OKLCH chroma ${chromaText} (greyscale cutoff: ${INK_WASH_GREYSCALE_CUTOFF}, inclusive).\n`,
      );
    }
  }
  // Advice, after the verdict: what the app would gain, each with the operation that does it.
  const notes = found.filter((d) => d.severity === "note");
  if (notes.length) {
    io.out(`\n${count(notes.length, "note")}, advice the app is fine without:\n`);
    for (const d of notes) io.out(`${formatDiagnostic(d)}\n`);
  }
  return 0;
}

/** Each hero film whose file is missing or breaks a rule of section-film.md §2, as an error. */
export function filmFindings(dir: string, content: ContentIR | undefined): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const [page, { sections = {} } = {}] of Object.entries(content?.pages ?? {}))
    for (const [name, section] of Object.entries(sections)) {
      const src = section.image?.film?.src;
      if (!src) continue;
      const file = join(dir, "public", src);
      const size = existsSync(file) ? statSync(file).size : undefined;
      // Read as the project's own file: Studio asks this too, for an agent (smithable_validate).
      const bytes =
        size === undefined || size > 50_000_000 ? undefined : readTreeOrNone(file, 50_000_000);
      const problems =
        size === undefined
          ? [`its file is not in public/${src}.`]
          : size > 50_000_000
            ? sizeProblems(size)
            : bytes
              ? readFilm(bytes).problems
              : [`its file public/${src} cannot be read.`];
      for (const problem of problems)
        found.push({
          severity: "error",
          code: "film-file",
          message: `The film ${src} of ${page} ${name}: ${problem}`,
          hint: `Put a file that meets the rules there, or remove the film: smithable op setSectionFilm ${page} ${name}`,
          file: join(dir, "smithable.content.yml"),
          line: 1,
          column: 1,
        });
    }
  return found;
}

/**
 * The privacy page's completeness (legal-page.md §6.3): what is missing and whether its operator
 * reviewed it, said by `smithable validate` alone, not by every command that loads the project.
 */
function privacyFindings(
  path: string,
  ir: SpecIR,
  auth: AuthIR | undefined,
  content: ContentIR | undefined,
  ux: UxIR | undefined,
): Diagnostic[] {
  const contextPath = join(dirname(path), "smithable.context.yml");
  // The privacy page's completeness (legal-page.md §6.3): what is missing, and its review.
  const contentFile = join(dirname(path), "smithable.content.yml");
  const contextText = existsSync(contextPath) ? readText(contextPath) : undefined;
  const { analytics } = contextFacts(contextText);
  const privacy = privacyCheck(
    ir,
    auth,
    content,
    { spec: path, content: contentFile },
    { analytics: Boolean(analytics) },
  );
  if (auth)
    for (const r of reviewsFor(ir, auth, content, ux, contextText))
      if (r.state !== "reviewed")
        privacy.push({
          severity: "warning",
          code: "privacy-unreviewed",
          message:
            r.state === "never"
              ? `The privacy page "${r.page}" has never been reviewed by its operator.`
              : `The privacy page "${r.page}" changed since its operator reviewed it on ${r.reviewed?.on}.`,
          hint: `Read it in Studio and review it, or smithable op reviewPrivacyPage ${r.page} ${r.facts} <today>.`,
          file: contentFile,
          line: 1,
          column: 1,
        });
  return [...privacy, ...pictureStyleFindings(dirname(path), ux)];
}

/**
 * smithable.ux.yml names an image style the placed pictures are not in (a hand edit of the key,
 * first-look.md §4.2): said, with the command that applies it; generation never tries to.
 */
function pictureStyleFindings(dir: string, ux: UxIR | undefined): Diagnostic[] {
  const style = ux?.pictures?.style;
  if (!style) return [];
  const other = Object.entries(readRecords(dir)).filter(([file, r]) => {
    if ((r.role !== "hero" && r.role !== "sample") || !r.style || r.style === style || !r.sha256)
      return false;
    const bytes = readTreeOrNone(join(dir, "public", "images", file), OWN_PICTURE);
    return bytes !== undefined && sha256(bytes) === r.sha256;
  });
  if (!other.length) return [];
  return [
    {
      severity: "warning",
      code: "picture-style-differs",
      message: `smithable.ux.yml says the pictures are ${style}, but ${other.length === 1 ? "one library picture is" : `${other.length} library pictures are`} in another style (${other.map(([f, r]) => `${f}: ${r.style}`).join(", ")}).`,
      hint: `Put them in that style with smithable op setPictureStyle ${style}, or set the style they are in.`,
      file: join(dir, "smithable.ux.yml"),
      line: 1,
      column: 1,
    },
  ];
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/**
 * Whose the sample records are (`owner:` in samples/<Model>.yml): one line per model whose
 * file names an owner, the records by number and title; a record without one is nobody's.
 */
export function sampleOwnersExplained(ir: SpecIR, samples: SamplesIR | undefined): string[] {
  return Object.entries(samples ?? {}).flatMap(([name, rows]) => {
    const model = ir.models.find((m) => m.name === name);
    if (!model || !rows.some((r) => r[SAMPLE_OWNER] !== undefined)) return [];
    const title = titleField(model);
    const said = rows.map((r, i) => {
      const what = typeof r[title] === "string" ? ` (${r[title]})` : "";
      const owner = r[SAMPLE_OWNER];
      return `${i + 1}${what} ${typeof owner === "string" ? `is ${owner}'s` : "is nobody's"}`;
    });
    return [`sample ${name} records: ${said.join(", ")}`];
  });
}

/** Where each detail of the firm that a page shows comes from: the part's own text, or `business`. */
function businessExplained(ir: SpecIR, content: ContentIR | undefined): string[] {
  if (!content?.business) return [];
  const { business } = content;
  const { content: shows, shown } = withBusiness(content, ir);
  const line = (["name", "address"] as const).filter((key) => business[key]).join(" and ");
  const lines = ir.pages.flatMap((page) =>
    (page.pattern.kind === "legal"
      ? [{ name: "operator", kind: "operator" }]
      : page.sections.filter(({ kind }) => kind === "contact" || kind === "footer")
    ).flatMap(({ name, kind }) => {
      const from = shown.filter((s) => s.page === page.id && s.section === name).map((s) => s.key);
      const texts = shows.pages[page.id]?.sections?.[name];
      const own = [...BUSINESS_TEXTS, ...(kind === "footer" ? (["text"] as const) : [])].filter(
        (key) => texts?.[key] && !from.includes(key),
      );
      const said = [
        from.length
          ? `${from.map((key) => (key === "text" ? `text (${line})` : key)).join(", ")} from business in smithable.content.yml`
          : "",
        own.length ? `${own.join(", ")} its own` : "",
      ].filter(Boolean);
      return said.length ? [`${page.id} ${name}: ${said.join("; ")}`] : [];
    }),
  );
  return lines.length
    ? lines
    : ["business in smithable.content.yml: shown nowhere (no part of the site has a place for it)"];
}

/**
 * What the spec leaves to the rules, said in words (`validate --explain`): each model's title
 * field, where its unique values are unique, what a conversation reads from it, and who may run
 * each action. The same functions the generated app is built from, so this is what it does.
 */
export function explainSpec(
  ir: SpecIR,
  auth: AuthIR,
  ux?: UxIR,
  language?: string,
  initials?: string,
): string {
  const lines: string[] = [];
  for (const fact of ux?.inherited?.used ?? [])
    lines.push(`${fact.path.join(".")}: ${fact.value} (theme ${fact.theme} default)`);
  for (const fact of ux?.inherited?.masked ?? [])
    lines.push(
      `${fact.path.join(".")}: explicit UX masks theme ${fact.theme} default ${fact.value}`,
    );
  for (const fact of ux?.inherited?.skipped ?? [])
    lines.push(
      `${fact.path.join(".")}: theme ${fact.theme} default ${fact.value} skipped: ${fact.reason}`,
    );
  // How the app writes times, dates, weeks and numbers (docs/design/formats.md §3).
  for (const [key, chosen] of Object.entries(formatsOf(ir.app, language)))
    lines.push(`${key}: ${chosen.value} (${chosen.reason || key})`);
  // The letters on the app's tile, its favicon (app-logo.md §0).
  lines.push(
    initials
      ? `initials: ${initials} (initials in smithable.content.yml)`
      : `initials: ${initialsOf(ir.app.name) || "none"} (by rule: the first letters of the name's first two words; initials in smithable.content.yml says otherwise)`,
  );
  const scope = (s: UniqueScope | undefined) => (s === "owner" ? "per owner" : "in the whole app");
  for (const model of ir.models) {
    lines.push(
      model.nameParts?.length
        ? `${model.name}: named by ${model.nameParts.map((p) => (p.through ? `${p.through}.${p.field}` : p.field)).join(" · ")} (namedBy)`
        : `${model.name}: named by ${titleField(model)} (by rule: the first short text, else the first long text, else the number)`,
    );
    if (model.window)
      lines.push(
        `${model.name}: ${windowWords(humanize(model.name), humanize(plural(model.name)))} (${WINDOW_KEY})`,
      );
    const uniques = [
      ...model.fields
        .filter((f) => f.unique || f.sequence)
        .map(
          (f) =>
            `${f.name} (${scope(uniqueScope(f.unique || Boolean(f.sequence), model, auth))}${f.sequence ? ", counting up" : ""})`,
        ),
      ...(model.unique ?? []).map(
        (u) => `${u.fields.join(" and ")} together (${scope(uniqueScope(u.scope, model, auth))})`,
      ),
    ];
    if (uniques.length) lines.push(`  unique: ${uniques.join("; ")}`);
    // A booking with a deadline: what it closes for its owner (appointments.md §10).
    const until = model.occupies?.cancelUntil;
    if (until && auth.signIn !== "none")
      lines.push(
        model.occupies?.closesChanges
          ? `  closed to its owner from ${until} before its start: cancel, move and delete (closesChanges)`
          : `  its owner cancels until ${until} before its start, and can still move or delete it after that (by rule: closesChanges: true in occupies closes that too)`,
      );
    // Places with a deadline: whether it closes a move too (booking.md §7). A locked reference moves nowhere.
    const places = model.capacity;
    if (places?.cancelUntil && auth.signIn !== "none") {
      const per = model.fields.find((f) => f.name === places.per);
      const deadline = deadlineText(places.cancelUntil);
      if (places.closesChanges)
        lines.push(
          `  closed to its owner from ${deadline}: delete, and a move to another ${places.per} (closesChanges)`,
        );
      else if (per?.locked !== true)
        lines.push(
          `  its owner deletes it until ${deadline}, and can still move it to another ${places.per} after that (by rule: closesChanges: true in capacity closes that too)`,
        );
    }
    // Pay to create: who may make one unheld, by the access rules (payments.md §3.2).
    if (model.heldByPayment) {
      const writers = modelAccess(model, auth).write.roles;
      lines.push(
        `  held until paid, unless made by the app${writers.length ? ` or by ${writers.join(", ")} (the roles that change everyone's)` : ""}`,
      );
    }
    const shownAsThread = ir.pages.some((p) =>
      Object.entries(ux?.pages[p.id]?.lists ?? {}).some(
        ([name, look]) =>
          look === "thread" &&
          ir.models
            .find((m) => m.name === pageModel(p))
            ?.fields.some(
              (f) =>
                f.name === name &&
                f.type.kind === "relation" &&
                f.type.many &&
                f.type.model === model.name,
            ),
      ),
    );
    if (shownAsThread) {
      const b = threadBindings(model);
      lines.push(
        `  as a conversation: the message is ${b.body?.name ?? "?"}${b.author ? `, written by ${b.author.name}` : ", nobody named"}${b.side ? `, ${b.side.field.name} says the side (${b.side.ours} is ours)` : ""}${b.ambiguous.length ? ` (by rule for ${b.ambiguous.join(", ")}: say it with thread)` : model.thread ? " (as thread says)" : " (by rule)"}`,
      );
    }
  }
  for (const action of ir.actions) {
    const a = actionAccess(action, auth, ir.models);
    // The owner's way in, where `actions: none` closes it for some roles: those it still opens it
    // for, beside the roles that run the action on any record.
    const own = a.among?.filter((r) => !a.roles.includes(r));
    const owner = own ? `the record's owner (${own.join(", ")})` : "the record's owner";
    const who = [...a.roles, ...(a.owner && own?.length !== 0 ? [owner] : [])];
    lines.push(
      `${action.name}${action.custom ? "" : ` (on ${action.on})`}: run by ${who.length ? who.join(", ") : "nobody"}`,
    );
  }
  // A contact block's kept copy: its reference to the record, filled by the server (marketplace.md §2.4).
  for (const page of ir.pages) {
    const c = page.contact;
    if (!c?.keep) continue;
    // Without `to` the block mails nobody: the outgoing entries of the kept model's creation do.
    const told = ir.outgoing.filter(
      ({ when }) => "event" in when && when.model === c.keep && when.event === "created",
    );
    const mails =
      c.to === "owner"
        ? "mails the record's owner"
        : c.to
          ? `mails the user in ${c.to}`
          : `mails nobody itself (${told.length ? `outgoing ${told.map((o) => o.name).join(", ")} tells of it` : `no outgoing entry tells of a new ${c.keep}; say to, or add one`})`;
    lines.push(
      `${page.id} contact: ${mails}, keeps a copy in ${c.keep}${c.link ? `, its ${c.link} filled with the record by the server (never from the message)` : ""}`,
    );
  }
  // A landing page's hero: the page its button opens when the spec names none, and its second.
  for (const page of ir.pages) {
    if (page.pattern.kind !== "landing") continue;
    const hero = page.pattern.sections.find((s) => s.kind === "hero");
    if (!hero) continue;
    const other = page.pattern.sections.find(
      (s) => s !== hero && s.button && !s.buttonSection,
    )?.button;
    const first = ir.navigation
      .flatMap((m) => m.pages)
      .find((id) => ir.pages.find((p) => p.id === id)?.pattern.kind !== "landing");
    // A visitor led to a page only signed-in people open gets this page's own form (T2093).
    const start = other ?? first;
    const form =
      auth.signIn !== "none" &&
      auth.public.pages.includes(page.id) &&
      start !== undefined &&
      !auth.public.pages.includes(start) &&
      page.pattern.sections.find((s) => s.kind === "contact" && s.form);
    // A button names a page, or a part of one, which it then leads to.
    const to = (target: string, part: string | undefined) =>
      part ? `leads to ${part} on ${target}` : `opens ${target}`;
    const opens = hero.button
      ? to(hero.button, hero.buttonSection)
      : form
        ? `leads to the form in ${form.name} (by rule: visitors may not open ${start}, and the page has a form they can send; say another page with button)`
        : `opens ${other ?? first ?? "nothing"} (by rule: ${other ? "the page's other section's button" : "the app's first page"}; say it with button)`;
    lines.push(
      `${page.id} hero: ${hero.hideButton ? "no first button (button: false)" : `button ${opens}`}; ${hero.secondButton ? `second button ${to(hero.secondButton, hero.secondButtonSection)}` : "no second button (secondButton)"}`,
    );
  }
  // A landing's records sections (T1945): in their list page's order, and the card's second line.
  for (const page of ir.pages) {
    if (page.pattern.kind !== "landing") continue;
    for (const section of page.pattern.sections) {
      if (section.kind !== "records" || !section.model) continue;
      const list = ir.pages.find(
        (p) => p.pattern.kind === "crud" && p.pattern.model === section.model,
      );
      const sort = list && ux?.pages[list.id]?.sort;
      const look = ux?.pages[page.id]?.looks?.[section.name];
      const line = [look?.line ?? []].flat().join(" to ");
      lines.push(
        `${page.id} ${section.name}: ${look?.layout === "week" ? "by day (a week)" : sort ? `in ${list?.id}'s order (sort ${sort})` : "newest first (by rule; the list page's sort says otherwise)"}; ${line ? `second line ${line} (line)` : "no second line (line)"}`,
      );
    }
  }
  // What each articles page reads (T2721): a part left out, by none or for want of a field, says none.
  for (const page of ir.pages) {
    const p = page.pattern;
    if (p.kind !== "articles") continue;
    const parts = (
      ["title", "body", "picture", "date", "address", "summary", "author"] as const
    ).map((k) => `${k} ${p[k] ?? "none"}`);
    lines.push(
      `${page.id} articles of ${p.model}: ${parts.join(", ")} (say a part, or none, with setArticles)`,
    );
  }
  // Each page's frame (page-sections.md §4; T1695): the ux file's frame, else its kind's.
  for (const page of ir.pages) {
    const kind = page.pattern.kind;
    const set = ux?.pages[page.id]?.frame;
    lines.push(
      kind === "onboarding"
        ? `${page.id} frame: its own (an onboarding page's)`
        : kind === "landing" || (kind === "articles" && auth.public.pages.includes(page.id))
          ? `${page.id} frame: site, a public page with the top menu and footer (by rule: landing pages and articles visitors open have it)`
          : set
            ? `${page.id} frame: ${set} (frame in smithable.ux.yml)`
            : `${page.id} frame: app, a workspace page with the app's menu (by rule: landing pages and public articles are public pages, the rest workspace pages; say it with frame)`,
    );
  }
  // Which pictures the release review asks about (picture-kinds.md §6): the hero's always, a
  // gallery's or mediaText's only when the spec says they are the owner's work, never by name.
  for (const page of ir.pages) {
    if (page.pattern.kind !== "landing") continue;
    for (const section of page.pattern.sections) {
      if (section.kind !== "gallery" && section.kind !== "mediaText") continue;
      lines.push(
        section.pictures === "work"
          ? `${page.id} ${section.name}: its pictures are the owner's work (pictures: work); the release review asks about those an AI made`
          : `${page.id} ${section.name}: its pictures are decoration, never asked about at release (say pictures: work for the owner's work)`,
      );
    }
  }
  // How a list page's filter on a reference is picked (A 208): the ux file's word, else the count.
  for (const page of ir.pages) {
    const model = ir.models.find((m) => m.name === pageModel(page));
    // Who the list offers Import from a file to (T1688): the import key, else the rule.
    if (model && page.pattern.kind === "crud") {
      const offer = importOffer(page, model, auth);
      const who =
        "all" in offer
          ? "everyone who may add one"
          : offer.roles.length
            ? offer.roles.join(", ")
            : "nobody";
      lines.push(
        `${page.id} import: offered to ${who} (${offer.byRule ? "by rule: the roles that may add one and see everyone's records in the list; say it with import" : "import"})`,
      );
    }
    // The cards' cover: the ux file's, else the model's first picture field.
    const look = ux?.pages[page.id];
    const cover = look?.view === "cards" && model ? cardCover(model, look) : undefined;
    if (cover)
      lines.push(
        `${page.id} cards: cover ${cover.field.name} (${cover.byRule ? "by rule: the model's first picture field; say it with cover" : "cover"})${look?.open === "picture" ? "; a card's picture opens whole (open: picture)" : ""}`,
      );
    const sorter = model && orderOnly(model, look);
    if (sorter)
      lines.push(
        `${page.id} cards: ${sorter.name} left out (by rule: an optional whole number the list is sorted by, with no bounds or default; name it in columns to show it)`,
      );
    for (const name of page.filters ?? []) {
      const field = model?.fields.find((x) => x.name === name);
      if (field?.type.kind !== "relation" || field.type.many || field.type.model === "User")
        continue;
      const to = field.type.model;
      const target = ir.models.find((m) => m.name === to);
      if (target && titleField(target) === "id") {
        lines.push(
          `${page.id} filter ${name}: pick list (${target.name} has no name to search by)`,
        );
        continue;
      }
      const said = ux?.pages[page.id]?.filterPick?.[name];
      lines.push(
        `${page.id} filter ${name}: pick ${said ?? "by count (search from 200 readable records)"}${said ? " (filters.pick)" : ""}`,
      );
    }
  }
  // A dashboard's lists of what is due: how far ahead each reaches, said or unsaid (7 days).
  for (const page of ir.pages)
    if (page.pattern.kind === "dashboard")
      for (const item of page.pattern.items)
        if (item.when) {
          const within = item.within ?? DUE_WITHIN;
          const span = `${within.amount} ${within.unit}${within.amount === 1 ? "" : "s"}`;
          lines.push(
            `${page.id} tile ${item.name}: due by ${item.when}, within ${span}${item.within ? " (within)" : " (unsaid)"}`,
          );
        }
  // A stage hero's list page (look-breadth §3): the one named, else the navigation's first.
  for (const page of ir.pages)
    for (const [name, look] of Object.entries(ux?.pages[page.id]?.looks ?? {}))
      if (look.layout === "stage") {
        const shown = stagePage(ir, look.stage);
        lines.push(
          `${page.id} ${name} stage: ${shown?.id ?? "no list page"}${look.stage ? " (stage)" : " (the first list page in the navigation)"}`,
        );
      }
  // A record's pictures large on its view (A 215): which field, by type.
  for (const page of ir.pages) {
    const look = ux?.pages[page.id]?.recordPictures;
    const model = ir.models.find((m) => m.name === pageModel(page));
    if (!look || !model) continue;
    lines.push(
      `${page.id} pictures (${look}): ${recordPicture(model)?.name ?? "none"} (the first picture field), on the read-only view`,
    );
  }
  // The reading views (reading-view.md §3): every key, said or by default.
  for (const page of ir.pages) {
    const { recordRead, listRead } = ux?.pages[page.id] ?? {};
    const how = (read: ListReadIR, key: (typeof READ_KEYS)[number], unsaid = "unsaid") =>
      read.said.includes(key) ? "(said)" : `(${unsaid})`;
    const shows = (read: ListReadIR) =>
      (["text", "picture"] as const)
        .map((key) => `${key} ${read[key] ?? "none"} ${how(read, key, "unsaid, by type")}, `)
        .join("");
    const turns = (read: ListReadIR) =>
      (["turn", "seconds", "opens", "fade", "awake"] as const)
        .filter((key) => key !== "seconds" || read.turn === "timed")
        .map((key) => `${key} ${read[key]} ${how(read, key)}`)
        .join(", ");
    if (recordRead) {
      const order = recordRead.order
        ? `${recordRead.order.field}${recordRead.order.descending ? ", the largest or latest first" : ""} (said)`
        : recordRead.model
          ? "in the order they were added (unsaid; `order` names a field)"
          : "the pictures' own";
      lines.push(
        `${page.id} reading view: parts ${recordRead.parts} (said), order ${order}, ${recordRead.model ? shows(recordRead) : ""}${turns(recordRead)}`,
      );
    }
    if (listRead)
      lines.push(
        `${page.id} list's reading view: the list's records in its own order and filters, ${shows(listRead)}${turns(listRead)}`,
      );
  }
  // A records section as a week (A 215): the date each record is placed by, said or unsaid.
  for (const page of ir.pages)
    for (const section of page.sections) {
      const look = ux?.pages[page.id]?.looks?.[section.name];
      const model = ir.models.find((m) => m.name === section.model);
      if (section.kind !== "records" || look?.layout !== "week" || !model) continue;
      const by = weekBy(model, look.by);
      lines.push(
        `${page.id} ${section.name} by ${by?.name ?? "no date"}${look.by ? " (by)" : " (unsaid, the first date)"}`,
      );
    }
  // A calendar's view and its time of day (A 215), with the kit's boundaries.
  for (const page of ir.pages) {
    if (page.pattern.kind !== "calendar") continue;
    const calendar = ux?.pages[page.id]?.calendar;
    lines.push(
      `${page.id} calendar view: ${calendar?.view ?? "week"}${calendar?.view ? " (view)" : " (unsaid)"}`,
    );
    if (calendar?.filters?.includes("timeOfDay"))
      lines.push(
        `${page.id} time of day: morning before 12:00, afternoon 12:00 to 17:00, evening from 17:00 (the kit's)`,
      );
  }
  // A record's summary (A 215): what its title row or its side panel shows, by type.
  for (const page of ir.pages) {
    const look = ux?.pages[page.id];
    const model =
      page.pattern.kind === "crud" ? ir.models.find((m) => m.name === pageModel(page)) : undefined;
    if (!model || !look || (!look.recordHeader && !look.formAside)) continue;
    const { status, amount, dates } = recordSummary(model, ux?.tones ?? {}, look.summaryFields);
    const where = [look.recordHeader && "header", look.formAside && "aside"]
      .filter(Boolean)
      .join(" and ");
    lines.push(
      `${page.id} summary (${where}): status ${status?.name ?? "none"}, amount ${amount?.name ?? "none"}, dates ${dates.map((d) => d.name).join(", ") || "none"} (${look.summaryFields ? "named slots; omitted slots use automatic selection" : "the first choice with tones, money, dates"})`,
    );
    if (look.recordHeader && look.formAside)
      lines.push(
        `${page.id} summary: ${status ? "the status in the title row, " : "no title row (no status), "}the amount and dates beside the form (both said)`,
      );
  }
  // Where the menu sits and its surface (look-gap §4): the ux file's word, else the default.
  lines.push(ux?.navigation ? `menu: ${ux.navigation} (navigation)` : "menu: sidebar (unsaid)");
  lines.push(
    ux?.chrome ? `menu surface: ${ux.chrome} (chrome)` : "menu surface: the theme's (unsaid)",
  );
  // The public site's menu (page-sections.md §4): its groups, or every page side by side.
  const site = siteMenus(ir, auth, ux);
  if (site.length)
    lines.push(
      `site menu: ${site.map((m) => (m.name === "main" ? m.pages.join(", ") : `${m.name} (${m.pages.join(", ")})`)).join(", ")} (${ir.siteNavigation ? "siteNavigation" : "the site's pages side by side, unsaid; group them with siteNavigation"})`,
    );
  return `${lines.join("\n")}\n`;
}
