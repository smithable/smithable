import { type AskIR, validateAsk } from "./ask-samples.js";
import { type AuthIR, validateAuth } from "./auth.js";
import { type ContentIR, type Language, validateContent } from "./content.js";
import { paymentsProviderNote, validateContext } from "./context-file.js";
import { cutoutFindings } from "./cutout.js";
import type { Diagnostic } from "./diagnostics.js";
import { type DrawingIR, parseDrawing } from "./drawing.js";
import { drawingFindings } from "./drawn-section.js";
import type { SpecIR } from "./ir.js";
import { KEPT_PATH, validateKept } from "./kept-rules.js";
import { type PersonIR, validatePeople } from "./people.js";
import type { SpecPlugin } from "./plugin.js";
import { requiredWarnings } from "./required-paths.js";
import { ASK_FILE, PEOPLE_FILE, type SamplesIR, validateSamples } from "./samples.js";
import { validateSpec } from "./spec.js";
import { parseTheme, type ThemeIR } from "./theme.js";
import { transitionWarnings } from "./unplaced-transitions.js";
import { sectionImages, type UxIR, validateUx } from "./ux.js";

/** A project's files as text. A file it does not have is left out, or undefined. */
export interface ProjectTexts {
  spec: string;
  auth?: string | undefined;
  content?: string | undefined;
  ux?: string | undefined;
  context?: string | undefined;
  kept?: string | undefined;
  /** The other languages' files (smithable.content.<language>.yml), by language. */
  translations?: Record<string, string> | undefined;
  /** By name in the project (`themes/house.yml`, `samples/Order.yml`), in name order. */
  themes?: Record<string, string>;
  drawings?: Record<string, string>;
  samples?: Record<string, string>;
}

/** What the check says of one file (of `samples/`, the folder); empty when it is in order. */
export interface FileFindings {
  /** As the project names it, and as the host does (`at`). */
  name: string;
  path: string;
  diagnostics: Diagnostic[];
}

export interface ReadProject {
  ir?: SpecIR;
  /** Also when it is in order by itself and only at odds with the spec: the findings say so. */
  auth?: AuthIR;
  /** With the other languages' texts, as `translations`. */
  content?: ContentIR;
  ux?: UxIR;
  themes: ThemeIR[];
  /** The project's drawings that can be read; one that cannot is said, and its section is its ordinary self. */
  drawings: DrawingIR[];
  samples?: SamplesIR;
  people?: PersonIR[];
  asks?: AskIR[];
  /** In the order the files are checked: each may lean on the ones before it. */
  files: FileFindings[];
}

/**
 * The one reader of a project: its files' texts, checked together. Every host calls this, so the
 * terminal and Studio's tab say the same of the same files. Pure. A file with an error is left out
 * and the rest is still read, for an editor to show; a host that wants a whole project stops at the
 * first of `files` with an error. Without a valid spec only what a file says by itself is checked.
 */
export function readProject(
  texts: ProjectTexts,
  options: {
    plugins?: SpecPlugin[];
    /** The project's own themes, by a host that has them parsed and not as text. */
    themes?: readonly ThemeIR[];
    /** And its drawings, likewise. */
    drawings?: readonly DrawingIR[];
    /** Where the host has a file, for the findings to name; its name in the project when not said. */
    at?: (name: string) => string;
  } = {},
): ReadProject {
  const files: FileFindings[] = [];
  const fileOf = (name: string, text: string) => ({ path: options.at?.(name) ?? name, text });
  const say = (name: string, diagnostics: Diagnostic[]) =>
    files.push({ name, path: options.at?.(name) ?? name, diagnostics });

  // The roles are needed to check smithable.yml; the full check of the auth file needs its IR.
  const authFile = texts.auth === undefined ? undefined : fileOf("smithable.auth.yml", texts.auth);
  const authAlone = authFile && validateAuth(authFile);
  const roles = authAlone?.auth?.roles.map((r) => r.name);
  const spec = validateSpec(fileOf("smithable.yml", texts.spec), {
    ...(roles ? { roles } : {}),
    plugins: options.plugins ?? [],
  });
  const { ir } = spec;
  const authRead = authFile && ir ? validateAuth(authFile, ir) : authAlone;
  const auth = authRead?.auth ?? authAlone?.auth;
  if (ir && authRead?.auth)
    spec.diagnostics.push(
      ...requiredWarnings(ir, authRead.auth, fileOf("smithable.yml", texts.spec)),
    );

  if (ir && (!authFile || authRead?.auth))
    spec.diagnostics.push(...transitionWarnings(ir, auth, fileOf("smithable.yml", texts.spec)));

  say("smithable.yml", spec.diagnostics);
  if (authRead) say("smithable.auth.yml", authRead.diagnostics);

  let content: ContentIR | undefined;
  if (ir && texts.content !== undefined) {
    const name = "smithable.content.yml";
    // With the auth rules: a mail may not tell its reader what they may not read.
    const read = validateContent(fileOf(name, texts.content), ir, undefined, auth);
    say(name, read.diagnostics);
    content = read.content;
    // Each other language's texts (docs/design/languages.md §2), against the content file.
    const translations: Partial<Record<Language, ContentIR>> = {};
    for (const language of content?.languages ?? []) {
      const text = texts.translations?.[language];
      if (!content || text === undefined) continue;
      const file = `smithable.content.${language}.yml`;
      const other = validateContent(fileOf(file, text), ir, { of: content, language }, auth);
      say(file, other.diagnostics);
      if (other.content) translations[language] = other.content;
    }
    if (content && Object.keys(translations).length) content = { ...content, translations };
  }

  // The project's own themes, which the ux file's preset may name.
  const themes = [...(options.themes ?? [])];
  for (const [name, text] of Object.entries(texts.themes ?? {})) {
    const { theme, diagnostics } = parseTheme(fileOf(name, text));
    say(name, diagnostics);
    if (theme) themes.push(theme);
  }
  // Its drawings, which a section's look may name. A damaged one stops nothing: the section it is
  // for is then shown as its other keys say.
  const drawings = [...(options.drawings ?? [])];
  for (const [name, text] of Object.entries(texts.drawings ?? {})) {
    const { drawing, diagnostics } = parseDrawing(fileOf(name, text));
    say(
      name,
      diagnostics.map((d) => ({ ...d, severity: "warning" as const })),
    );
    if (drawing) drawings.push(drawing);
  }
  let ux: UxIR | undefined;
  if (ir && texts.ux !== undefined) {
    const file = fileOf("smithable.ux.yml", texts.ux);
    const read = validateUx(file, ir, themes, auth, sectionImages(content));
    say("smithable.ux.yml", [
      ...read.diagnostics,
      // A host that does not give its drawings, as an editor of one file, cannot say one is missing.
      ...(options.drawings || texts.drawings
        ? drawingFindings(ir, read.ux, drawings, file.path)
        : []),
    ]);
    ux = read.ux;
  }
  // A licensed cut-out stands only in a split hero's own picture, which the two files say together.
  if (ir && content) {
    const { path } = fileOf("smithable.content.yml", "");
    say("smithable.content.yml", cutoutFindings(ir, content, ux, path));
  }

  const samples = Object.entries(texts.samples ?? {}).map(([name, text]) => fileOf(name, text));
  const sampleText = (kind: string) =>
    Object.entries(texts.samples ?? {}).find(
      ([name]) => name.replace(/^.*\//, "").replace(/\.ya?ml$/, "") === kind,
    );
  // The sample users, people of the sample data who act in a development build.
  let people: PersonIR[] | undefined;
  const peopleText = sampleText(PEOPLE_FILE);
  if (peopleText && auth) {
    const read = validatePeople(fileOf(...peopleText), auth);
    say(peopleText[0], read.diagnostics);
    people = read.people;
  }
  // The project's sample records, seeded instead of generated ones.
  let records: SamplesIR | undefined;
  if (ir && samples.length) {
    // A record may name a sample user as its owner.
    const owners = { people: people ?? [], ...(auth ? { auth } : {}) };
    const read = validateSamples(samples, ir, content, owners);
    say("samples", read.diagnostics);
    records = read.samples;
  }
  // The Ask check's questions (docs/design/ask-words.md §4): stale names are warnings, said here.
  let asks: AskIR[] | undefined;
  const askText = sampleText(ASK_FILE);
  if (askText && ir) {
    const read = validateAsk(fileOf(...askText), ir, auth);
    say(askText[0], read.diagnostics);
    asks = read.asks;
  }

  const contextName = "smithable.context.yml";
  if (texts.context !== undefined)
    say(contextName, validateContext(fileOf(contextName, texts.context)));
  // The rules the owner keeps checked: what one needs and the app lacks is a warning.
  if (texts.kept !== undefined) {
    const app = ir && { ir, ...(auth ? { auth } : {}) };
    say(KEPT_PATH, validateKept(fileOf(KEPT_PATH, texts.kept), app).diagnostics);
  }
  // A note, not a failure: payments work with fake until a release (payments.md §3.5).
  const { path } = fileOf(contextName, "");
  const note =
    ir &&
    paymentsProviderNote(ir, {
      path,
      ...(texts.context === undefined ? {} : { text: texts.context }),
    });
  if (note) say(contextName, [note]);

  return {
    ...(ir ? { ir } : {}),
    ...(auth ? { auth } : {}),
    ...(content ? { content } : {}),
    ...(ux ? { ux } : {}),
    themes,
    drawings,
    ...(records ? { samples: records } : {}),
    ...(people ? { people } : {}),
    ...(asks ? { asks } : {}),
    files,
  };
}
