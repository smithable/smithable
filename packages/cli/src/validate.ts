import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { explainAnswers, marksExplained, payLinksExplained } from "@smithable/adapter-tanstack";
import {
  type AskIR,
  type AuthIR,
  actionAccess,
  BUSINESS_TEXTS,
  type ContentIR,
  cardCover,
  cardLine,
  cardSpan,
  cardText,
  cardTexts,
  carriesExplained,
  closedLists,
  conditionText,
  type Diagnostic,
  type DrawingIR,
  DUE_WITHIN,
  datesBy,
  deadlineText,
  formatDiagnostic,
  formatsOf,
  hasErrors,
  humanize,
  importOffer,
  initialsOf,
  KEPT_PATH,
  LANGUAGES,
  type Language,
  type ListReadIR,
  modelAccess,
  orderOnly,
  ownedThrough,
  type PersonIR,
  pageModel,
  parseDrawing,
  parseTheme,
  plural,
  privacyCheck,
  type READ_KEYS,
  readProject,
  recordPicture,
  recordSummary,
  requiredPaths,
  resolveLook,
  SAMPLE_OWNER,
  type SamplesIR,
  type SpecIR,
  type SpecPlugin,
  siteButton,
  siteMenus,
  stagePage,
  type ThemeIR,
  threadBindings,
  titleField,
  translationPath,
  type UniqueScope,
  type UxIR,
  uniqueScope,
  WINDOW_KEY,
  weekBy,
  windowWords,
  withBusiness,
  writeExplicit,
  YamlEditor,
} from "@smithable/core";
import { customDiagnostics } from "./custom-code.js";
import {
  type DefaultSources,
  explainFields,
  explainPageDefaults,
  explainSignUp,
  explainThemes,
} from "./defaults-explained.js";
import { readFilm, sizeProblems } from "./film-check.js";
import { appFiles } from "./generate.js";
import { hostedLevel, levelWarnings } from "./hosted-level.js";
import type { Io } from "./io.js";
import { mediaFindings } from "./media-cache.js";
import { INK_WASH_GREYSCALE_CUTOFF, inkWashTreatment } from "./picture-recolour.js";
import { badgeExplained, OWN_PICTURE, readRecords, sha256 } from "./picture-style.js";
import { loadPlugins } from "./plugins.js";
import { contextFacts, reviewsFor } from "./privacy-review.js";
import { readTreeOrNone, readTreeText, treeText } from "./secrets.js";
import { unlistedDiagnostics } from "./unlisted.js";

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
  /** For a command that answers a question: its answer comes first, so only errors are said. */
  errorsOnly = false,
): {
  ir?: SpecIR;
  auth?: AuthIR;
  content?: ContentIR;
  ux?: UxIR;
  /** The project's drawings (drawings/<name>.yml). */
  drawings?: DrawingIR[];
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
    for (const d of diagnostics)
      if (d.severity === "error" || (d.severity !== "note" && !errorsOnly))
        io.err(`${formatDiagnostic(d)}\n`);
  };
  const failed = (file: string, diagnostics: Diagnostic[]) => {
    const errors = diagnostics.filter((d) => d.severity === "error").length;
    io.err(`\n${errors} ${errors === 1 ? "error" : "errors"} in ${file}.\n`);
    return { path };
  };

  const dir = dirname(path);
  const authPath = join(dir, "smithable.auth.yml");
  if (!existsSync(authPath)) {
    io.err(
      `${authPath} is missing. Every project has one; for an app without sign-in it contains:\n\n  smithableAuth: 0.1\n  signIn: none\n`,
    );
    return { path };
  }
  const auth = readText(authPath);
  let plugins: SpecPlugin[];
  try {
    plugins = loadPlugins(dir, extraPlugins);
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return { path };
  }
  const optional = (name: string) => {
    const file = join(dir, name);
    return existsSync(file) ? readText(file) : undefined;
  };
  const folder = (name: string) =>
    Object.fromEntries(
      projectFiles(dir, name).map((file) => [`${name}/${basename(file)}`, readText(file)]),
    );
  const translations = projectTranslations(dir);
  const { files, themes, drawings, ...project } = readProject(
    {
      spec: text,
      auth,
      content: optional("smithable.content.yml"),
      translations,
      themes: folder("themes"),
      drawings: folder("drawings"),
      ux: optional("smithable.ux.yml"),
      samples: folder("samples"),
      context: optional("smithable.context.yml"),
      kept: optional(KEPT_PATH),
    },
    { plugins, at: (name) => (name === "smithable.yml" ? path : join(dir, name)) },
  );
  // The texts of a language the app is in and has no file for: not wrong, so no finding.
  const missing = (project.content?.languages ?? []).filter((l) => translations[l] === undefined);
  for (const { name, path: file, diagnostics } of files) {
    print(diagnostics);
    // The first file with an error ends it: what comes after leans on it.
    if (hasErrors(diagnostics)) return failed(file, diagnostics);
    // On the hosted service at Strict: a sign-in provider the level does not allow.
    if (name === "smithable.auth.yml" && project.auth)
      print(levelWarnings(hostedLevel(), project.auth, { path: authPath, text: auth }));
    if (name === "smithable.content.yml")
      for (const language of missing.splice(0))
        io.err(
          `${join(dir, translationPath(language))} is missing: the app is in ${language} ("languages"), and its texts show in the app's own language. smithable op addLanguage ${language} writes it.\n`,
        );
  }
  return {
    ...project,
    path,
    plugins,
    ...(themes.length ? { themes } : {}),
    ...(drawings.length ? { drawings } : {}),
  };
}

/** `loadSpec` for a command that asks something of the app: warnings are `validate`'s to say. */
export const askSpec = (dir: string, io: Io) => loadSpec(dir, io, [], undefined, true);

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

/** The project's drawings that can be read, for operations; `loadSpec` says what is wrong with the others. */
export function projectDrawings(dir: string): DrawingIR[] {
  return projectFiles(dir, "drawings").flatMap((file) => {
    const { drawing } = parseDrawing({ path: file, text: readText(file) });
    return drawing ? [drawing] : [];
  });
}

/** The theme files of a project: themes/<name>.yml, in name order. */
export function projectThemeFiles(dir: string): string[] {
  return projectFiles(dir, "themes");
}

/** The YAML files in a project folder (themes/, drawings/, samples/), in name order. */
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
    const loaded = loadSpec(target, { ...io, err: () => {} }, extraPlugins, found);
    const { ir, path, auth, content, ux, themes } = loaded;
    const films = ir && path ? filmFindings(dirname(path), content) : [];
    const unnamed =
      ir && path && auth ? unlistedDiagnostics(dirname(path), { ...loaded, ir, auth }) : [];
    if (ir && path)
      found.push(
        ...privacyFindings(path, ir, auth, content, ux),
        ...pageModesFindings(path, ux, themes),
        ...mediaFindings(dirname(path)),
        ...(auth ? customDiagnostics(dirname(path), { ir, auth, content, ux }) : []),
        ...unnamed,
        ...films,
      );
    const valid = Boolean(ir) && films.length === 0 && unnamed.length === 0;
    io.out(`${JSON.stringify({ valid, diagnostics: found }, null, 2)}\n`);
    return valid ? 0 : 1;
  }
  const found: Diagnostic[] = [];
  const loaded = loadSpec(target, io, extraPlugins, found);
  const { ir, path, auth, ux, themes, content, samples } = loaded;
  // Studio loads specs too and names its own next step, so this one is the command's alone.
  if (!ir && !existsSync(path))
    io.err("Run this in a project's folder, or make a project with smithable new my-app.\n");
  if (!ir) return 1;
  // Warnings after loading, from validate alone: the privacy page's completeness and review.
  for (const d of privacyFindings(path, ir, auth, content, ux)) io.err(`${formatDiagnostic(d)}\n`);
  for (const d of pageModesFindings(path, ux, themes)) io.err(`${formatDiagnostic(d)}\n`);
  // A stored picture whose files are not here shows its frame (media-storage.md §3): a warning.
  for (const d of mediaFindings(dirname(path))) io.err(`${formatDiagnostic(d)}\n`);
  // The app's own code outside the approved surface (custom-code-surface.md §4): a warning.
  if (auth)
    for (const d of customDiagnostics(dirname(path), { ir, auth, content, ux }))
      io.err(`${formatDiagnostic(d)}\n`);
  // What would answer without the spec naming it: an error, though no operation is held up by it.
  const unnamed = auth ? unlistedDiagnostics(dirname(path), { ...loaded, ir, auth }) : [];
  for (const d of unnamed) io.err(`${formatDiagnostic(d)}\n`);
  // A film's bytes, read as Studio reads them at upload (section-film.md §2): one placed by hand
  // that breaks a rule fails the check.
  const films = filmFindings(dirname(path), content);
  for (const d of films) io.err(`${formatDiagnostic(d)}\n`);
  if (films.length || unnamed.length) return 1;
  io.out(
    `${path} is valid: ${count(ir.models.length, "model")}, ${count(ir.pages.length, "page")}.\n`,
  );
  // --write records the supported defaults. The explanation uses the resulting spec either way.
  let shown = { ir, auth, ux, themes, content };
  let specText = write || explain ? readText(path) : "";
  if (write) {
    const result = writeExplicit(specText, ir, auth, ux);
    if (result.written.length) {
      writeFileSync(path, result.text);
      specText = result.text;
      io.out(`\nWritten into ${path}:\n${result.written.map((w) => `  ${w}\n`).join("")}`);
      const again = loadSpec(target, { ...io, err: () => {} }, extraPlugins);
      if (again.ir)
        shown = {
          ir: again.ir,
          auth: again.auth,
          ux: again.ux,
          themes: again.themes,
          content: again.content,
        };
    } else io.out("\nNo more defaults to write into smithable.yml.\n");
  }
  const dir = dirname(path);
  const uxPath = join(dir, "smithable.ux.yml");
  const explanation =
    (write || explain) && shown.auth
      ? specExplanation(
          shown.ir,
          shown.auth,
          shown.ux,
          shown.content?.language,
          shown.content?.initials,
          {
            spec: new YamlEditor(specText),
            auth: new YamlEditor(readText(join(dir, "smithable.auth.yml"))),
            uxText: existsSync(uxPath) ? readText(uxPath) : "",
            content: shown.content,
            themes: shown.themes,
          },
        )
      : undefined;
  if (write && explanation?.rules.length) {
    io.out(
      `\nStill left to the rules:\n${explanation.rules.map((line) => `  ${line}\n`).join("")}`,
    );
  }
  if (explain && shown.auth) {
    io.out(
      `${explainAnswers(
        appFiles(dirname(path), { ...loaded, ...shown, auth: shown.auth }, {}),
        shown.auth,
      )}\n`,
    );
    if (explanation) io.out(`\n${explanation.lines.join("\n")}\n`);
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
 * A page's own theme whose modes are not the app's: the browser's own parts, the hover colors
 * and the choice of appearance follow the app's theme (`modes`), so the page is only partly in it.
 */
function pageModesFindings(path: string, ux?: UxIR, themes?: ThemeIR[]): Diagnostic[] {
  if (!ux) return [];
  const app = resolveLook(ux, themes).theme;
  return Object.entries(ux.pages).flatMap(([page, { theme }]) => {
    if (!theme) return [];
    const own = resolveLook(ux, themes, page).theme;
    if (own.modes === app.modes) return [];
    const shown = (modes: ThemeIR["modes"]) =>
      modes === "both" ? "light and dark" : `${modes} only`;
    return [
      {
        severity: "warning" as const,
        code: "page-theme-modes",
        message: `The page ${page} has the theme ${own.name} (${shown(own.modes)}) and the app ${app.name} (${shown(app.modes)}): the appearance choice, scroll bars, date fields and hover colors follow the app's.`,
        hint: "Give the page a theme with the same modes as the app's.",
        file: join(dirname(path), "smithable.ux.yml"),
        line: 1,
        column: 1,
      },
    ];
  });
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

/**
 * In an app in another language than English, each model without a `pluralLabel`: what the app
 * calls several of them, made by the English rule (the warning plural-in-english asks for the word).
 */
function pluralsExplained(ir: SpecIR, content: ContentIR | undefined): string[] {
  if (!content || content.language === "en") return [];
  return ir.models.flatMap(({ name }) => {
    const { label, pluralLabel } = content.models[name] ?? {};
    if (pluralLabel) return [];
    const made = label ? plural(label) : humanize(plural(name));
    return [
      `${name}: several are called "${made}" (by rule: an English plural; pluralLabel in smithable.content.yml says otherwise)`,
    ];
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
  language?: Language,
  initials?: string,
): string {
  return `${specExplanation(ir, auth, ux, language, initials).lines.join("\n")}\n`;
}

function specExplanation(
  ir: SpecIR,
  auth: AuthIR,
  ux?: UxIR,
  language?: Language,
  initials?: string,
  source: DefaultSources = {},
) {
  const lines: string[] = [];
  const rules: string[] = [];
  const say = (text: string, inferred: boolean | string) => {
    lines.push(text);
    if (inferred) rules.push((typeof inferred === "string" ? inferred : text).trimStart());
  };
  const paths = requiredPaths(ir, auth);
  if (paths.length) {
    lines.push(
      "Required fields on new records through list pages and their standard actions (excludes existing records, custom code and edits to generated files):",
    );
    for (const path of paths) {
      const result = path.verdict === "unknown" ? "cannot tell" : path.verdict;
      lines.push(`  ${path.model}.${path.field} — ${result}. ${path.reason}`);
    }
  }
  const fields = ir.models.flatMap((model) => model.fields);
  if (fields.some((f) => f.locked || f.requiredWhen))
    lines.push(
      "Locks use the previous record. Only an explicit set overrides a lock. Requirements use proposed stored values and previously loaded computed values on edit.",
    );
  if (fields.some((f) => f.sequence))
    lines.push("Actions leave sequence numbers to the app. A new record gets the next number.");
  if (fields.some((f) => f.byApp && !f.sequence))
    lines.push(
      "Fields marked by: app stay off the form. Defaults, actions, incoming entries, code and mapped imports can supply them.",
    );
  if (ir.actions.some((a) => !a.custom && a.merge))
    lines.push(
      "A merge that would clear a required reference on the record that stays is refused in full.",
    );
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
    say(`${key}: ${chosen.value} (${chosen.reason || key})`, Boolean(chosen.reason));
  explainSignUp(auth, source.auth, say);
  explainThemes(ux, source, say);
  explainFields(ux, source, say);
  // The letters on the app's tile, its favicon (app-logo.md §0).
  say(
    initials
      ? `initials: ${initials} (initials in smithable.content.yml)`
      : `initials: ${initialsOf(ir.app.name) || "none"} (by rule: the first letters of the name's first two words; initials in smithable.content.yml says otherwise)`,
    !initials,
  );
  for (const page of ir.pages) explainPageDefaults(page, ir, auth, ux, source, say);
  const scope = (s: UniqueScope | undefined) => (s === "owner" ? "per owner" : "in the whole app");
  for (const model of ir.models) {
    say(
      model.nameParts?.length
        ? `${model.name}: named by ${model.nameParts.map((p) => (p.through ? `${p.through}.${p.field}` : p.field)).join(" · ")} (namedBy)`
        : `${model.name}: named by ${titleField(model)} (by rule: the first short text, else the first long text, else the number)`,
      !model.nameParts?.length,
    );
    if (model.window)
      lines.push(
        `${model.name}: ${windowWords(humanize(model.name), humanize(plural(model.name)))} (${WINDOW_KEY})`,
      );
    const above = auth.signIn === "none" ? undefined : ownedThrough(model, ir.models);
    if (above)
      lines.push(
        `  read by everyone signed in who reads its ${above.name} (ownedBy: ${model.ownedBy})`,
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
    // What its state closes: its own fields, and the records in its lists (closed-lines.md §6).
    const closed = closedLists(ir).filter((c) => c.parent === model);
    const locks = new Map<string, string[]>();
    for (const f of model.fields)
      if (f.locked && !closed.some((c) => c.list === f)) {
        const when = f.locked === true ? "once made" : `while ${conditionText(f.locked)}`;
        locks.set(when, [...(locks.get(when) ?? []), f.name]);
      }
    for (const [when, fields] of locks)
      lines.push(`  locked ${when}: ${fields.join(", ")} (an action that sets one may)`);
    for (const c of closed)
      lines.push(
        `  its ${c.list.name} are closed while ${conditionText(c.when)}: none is added, changed, moved or deleted, by anyone; an action that says so may`,
      );
    // A booking with a deadline: what it closes for its owner (appointments.md §10).
    const until = model.occupies?.cancelUntil;
    if (until && auth.signIn !== "none")
      say(
        model.occupies?.closesChanges
          ? `  closed to its owner from ${until} before its start: cancel, move and delete (closesChanges)`
          : `  its owner cancels until ${until} before its start, and can still move or delete it after that (by rule: closesChanges: true in occupies closes that too)`,
        !model.occupies?.closesChanges,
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
        say(
          `  its owner deletes it until ${deadline}, and can still move it to another ${places.per} after that (by rule: closesChanges: true in capacity closes that too)`,
          true,
        );
    }
    // Pay to create: who may make one unheld, by the access rules (payments.md §3.2).
    if (model.heldByPayment) {
      const writers = modelAccess(model, auth).write.roles;
      lines.push(
        `  held until paid, unless made by the app${writers.length ? ` or by ${writers.join(", ")} (the roles that change everyone's)` : ""}`,
      );
    }
    // Once paid, by the access rules too (payments.md §4.8).
    for (const { name, amount } of ir.payments.filter((p) => p.on === model.name))
      lines.push(
        `  once paid (${name}), ${amount} is changed and the record deleted only by ${[...modelAccess(model, auth).write.roles, "the app"].join(", ")} (the roles that change everyone's)`,
      );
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
      say(
        `  as a conversation: the message is ${b.body?.name ?? "?"}${b.author ? `, written by ${b.author.name}` : ", nobody named"}${b.side ? `, ${b.side.field.name} says the side (${b.side.ours} is ours)` : ""}${b.ambiguous.length ? ` (by rule for ${b.ambiguous.join(", ")}: say it with thread)` : model.thread ? " (as thread says)" : " (by rule)"}`,
        !model.thread || b.ambiguous.length > 0,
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
    say(
      `${action.name}${action.custom ? "" : ` (on ${action.on})`}: run by ${who.length ? who.join(", ") : "nobody"}`,
      !action.custom && auth.signIn !== "none",
    );
  }
  // What each mail and call carries (outgoing-templates.md §2).
  for (const line of carriesExplained(ir, auth)) say(line, line.includes("(by rule:"));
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
    say(
      `${page.id} hero: ${hero.hideButton ? "no first button (button: false)" : `button ${opens}`}; ${hero.secondButton ? `second button ${to(hero.secondButton, hero.secondButtonSection)}` : "no second button (secondButton)"}`,
      !hero.hideButton && !hero.button,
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
      const model = ir.models.find((m) => m.name === section.model);
      const span = model && cardSpan(cardLine(model, look?.line));
      const line = [look?.line ?? []].flat().join(span ? " to " : ", ");
      const own = look?.sort && `in an order of its own (sort ${look.sort})`;
      say(
        `${page.id} ${section.name}: ${look?.layout === "week" ? "by day (a week)" : own ? own : sort ? `in ${list?.id}'s order (sort ${sort})` : "newest first (by rule; the list page's sort says otherwise)"}; ${line ? `second line ${line} (line)` : "no second line (line)"}`,
        look?.layout !== "week" && !own && !sort,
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
    say(
      kind === "onboarding"
        ? `${page.id} frame: its own (an onboarding page's)`
        : kind === "landing" || (kind === "articles" && auth.public.pages.includes(page.id))
          ? `${page.id} frame: site, a public page with the top menu and footer (by rule: landing pages and articles visitors open have it)`
          : set
            ? `${page.id} frame: ${set} (frame in smithable.ux.yml)`
            : `${page.id} frame: app, a workspace page with the app's menu (by rule: landing pages and public articles are public pages, the rest workspace pages; say it with frame)`,
      kind !== "onboarding" &&
        (kind === "landing" ||
          (kind === "articles" && auth.public.pages.includes(page.id)) ||
          !set),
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
      say(
        `${page.id} import: offered to ${who} (${"needs" in offer && offer.needs ? `every ${humanize(model.name).toLowerCase()} needs ${offer.needs.map((f) => f.name).join(" and ")}, which no file can give` : offer.byRule ? "by rule: the roles that may add one and see everyone's records in the list; say it with import" : "import"})`,
        Boolean(offer.byRule),
      );
    }
    // The cards' cover: the ux file's, else the model's first picture field.
    const look = ux?.pages[page.id];
    const cover = look?.view === "cards" && model ? cardCover(model, look) : undefined;
    if (cover)
      say(
        `${page.id} cards: cover ${cover.field.name} (${cover.byRule ? "by rule: the model's first picture field; say it with cover" : "cover"})${look?.open === "picture" ? "; a card's picture opens whole (open: picture)" : ""}`,
        cover.byRule,
      );
    // The text under a card's title, for a model with a long text to say: a phone's cards too.
    if (model && page.pattern.kind === "crud" && cardTexts(model).length) {
      const text = cardText(model, look);
      say(
        `${page.id} cards: ${text.field ? `text ${text.field.name}` : "no text"} (${text.byRule ? "by rule: the model's first required long text; say it with text" : "text"})`,
        text.byRule,
      );
    }
    const sorter = model && orderOnly(model, look);
    if (sorter)
      say(
        `${page.id} cards: ${sorter.name} left out (by rule: an optional whole number the list is sorted by, with no bounds or default; name it in columns to show it)`,
        true,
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
      say(
        `${page.id} filter ${name}: pick ${said ?? "by count (search from 200 readable records)"}${said ? " (filters.pick)" : ""}`,
        !said,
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
          say(
            `${page.id} tile ${item.name}: due by ${item.when}, within ${span}${item.within ? " (within)" : " (unsaid)"}`,
            !item.within,
          );
        }
  // A stage hero's list page (look-breadth §3): the one named, else the navigation's first.
  for (const page of ir.pages)
    for (const [name, look] of Object.entries(ux?.pages[page.id]?.looks ?? {}))
      if (look.layout === "stage") {
        const shown = stagePage(ir, look.stage);
        say(
          `${page.id} ${name} stage: ${shown?.id ?? "no list page"}${look.stage ? " (stage)" : " (the first list page in the navigation)"}`,
          !look.stage,
        );
      }
  // A record's pictures large on its view (A 215): which field, by type.
  for (const page of ir.pages) {
    const look = ux?.pages[page.id]?.recordPictures;
    const model = ir.models.find((m) => m.name === pageModel(page));
    if (!look || !model) continue;
    say(
      `${page.id} pictures (${look}): ${recordPicture(model)?.name ?? "none"} (the first picture field), on the read-only view`,
      true,
    );
  }
  // The reading views (reading-view.md §3): every key, said or by default.
  for (const page of ir.pages) {
    const { recordRead, listRead } = ux?.pages[page.id] ?? {};
    const how = (read: ListReadIR, key: (typeof READ_KEYS)[number], unsaid = "unsaid") =>
      read.said.includes(key) ? "(said)" : `(${unsaid})`;
    const shows = (read: ListReadIR) =>
      (["text", "picture", "sound"] as const)
        .map((key) => `${key} ${read[key] ?? "none"} ${how(read, key, "unsaid, by type")}, `)
        .join("");
    const turns = (read: ListReadIR) =>
      (["turn", "seconds", "opens", "fade", "awake"] as const)
        .filter((key) => key !== "seconds" || read.turn === "timed")
        .map((key) => `${key} ${read[key]} ${how(read, key)}`)
        .join(", ") +
      // docs/design/sound.md §6.
      (!read.awake && read.turn !== "hand"
        ? "; the screen is not kept on, so a phone may go to sleep and the turning stop there"
        : "");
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
  // A records section as a week (A 215) or as dates: the date each record is placed by, said or unsaid.
  for (const page of ir.pages)
    for (const section of page.sections) {
      const look = ux?.pages[page.id]?.looks?.[section.name];
      const model = ir.models.find((m) => m.name === section.model);
      if (section.kind !== "records" || !look || !model) continue;
      const dates = look.layout === "dates" ? datesBy(model, look) : undefined;
      if (look.layout !== "week" && !dates) continue;
      const by = dates?.starts ?? weekBy(model, look.by);
      say(
        `${page.id} ${section.name} by ${by?.name ?? "no date"}${look.by ? " (by)" : " (unsaid, the first date)"}${dates ? `, those to come${dates.ends ? ` or under way until ${dates.ends.name}` : ""}` : ""}`,
        !look.by,
      );
    }
  // A calendar's view and its time of day (A 215), with the kit's boundaries.
  for (const page of ir.pages) {
    if (page.pattern.kind !== "calendar") continue;
    const calendar = ux?.pages[page.id]?.calendar;
    say(
      `${page.id} calendar view: ${calendar?.view ?? "week"}${calendar?.view ? " (view)" : " (unsaid)"}`,
      !calendar?.view,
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
    say(
      `${page.id} summary (${where}): status ${status?.name ?? "none"}, amount ${amount?.name ?? "none"}, dates ${dates.map((d) => d.name).join(", ") || "none"} (${look.summaryFields ? "named slots; omitted slots use automatic selection" : "the first choice with tones, money, dates"})`,
      !look.summaryFields ||
        ["status", "amount", "dates"].some((key) => !Object.hasOwn(look.summaryFields ?? {}, key)),
    );
    if (look.recordHeader && look.formAside)
      lines.push(
        `${page.id} summary: ${status ? "the status in the title row, " : "no title row (no status), "}the amount and dates beside the form (both said)`,
      );
  }
  // Where the menu sits and its surface (look-gap §4): the ux file's word, else the default.
  say(
    ux?.navigation ? `menu: ${ux.navigation} (navigation)` : "menu: sidebar (unsaid)",
    !ux?.navigation,
  );
  say(
    ux?.chrome ? `menu surface: ${ux.chrome} (chrome)` : "menu surface: the theme's (unsaid)",
    !ux?.chrome,
  );
  // The public site's menu (page-sections.md §4): its groups, or every page side by side.
  const site = siteMenus(ir, auth, ux);
  if (site.length)
    say(
      `site menu: ${site.map((m) => (m.name === "main" ? m.pages.join(", ") : `${m.name} (${m.pages.join(", ")})`)).join(", ")} (${ir.siteNavigation ? "siteNavigation" : "the site's pages side by side, unsaid; group them with siteNavigation"})`,
      !ir.siteNavigation,
    );
  const filled = siteButton(ir, auth, ux);
  if (filled) say(`site header's filled button: ${filled} (siteNavigation.button)`, false);
  for (const line of pluralsExplained(ir, source.content)) say(line, true);
  return { lines, rules };
}
