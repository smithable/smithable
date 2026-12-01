import {
  type AuthIR,
  appInitials,
  drawableCut,
  emptyContent,
  emptyUx,
  formatsOf,
  frameHost,
  hexOf,
  isUpload,
  kebab,
  MAP_KEY,
  type MapCut,
  mapProblemOf,
  mapSections,
  partSections,
  resolveLook,
  type SpecIR,
  storesFiles,
  translationMap,
  type UxIR,
} from "@smithable/core";
import { accessTestSource } from "./access-test.js";
import {
  actionInputModule,
  actionModule,
  actionRoute,
  actionStub,
  customActionServer,
  queryContract,
  queryStub,
  standardActionModule,
  standardActionServer,
} from "./actions.js";
import { apiModule, apiParts, apiRoutes, askModule, mcpModule, mcpRoute } from "./api.js";
import {
  authModule,
  hasInvitations,
  hasSignIn,
  SIGN_IN_KIT,
  signInReadme,
  signInRoute,
  userChoicesModule,
  usersModule,
  viewerModule,
} from "./auth.js";
import { calculatorFiles } from "./calculators.js";
import { cardModule, cardRoute, cardServerFnModule } from "./card.js";
import { dataModule, isMarkdown, modelModule, modelSchemaModule, trashModule } from "./data.js";
import { doorModule, doorRoutes, peopleModule, samplePeople } from "./dev-door.js";
import { examplesTest } from "./examples.js";
import { formulasModuleSource, formulasTestSource, hasFormulas } from "./formulas.js";
import { hooksModule, hooksStub } from "./hooks.js";
import { importFunctions, importModels, importModule } from "./import-module.js";
import { incomingRoute, incomingStub } from "./incoming.js";
import { hasKeys, keysModule, keysTestSource } from "./keys.js";
import { mergeActionModule, mergeActionServer } from "./merge.js";
import { named, nameModule } from "./names.js";
import {
  linkEntries,
  linkedModels,
  liveModels,
  liveRoute,
  outgoingModule,
  payEntries,
  pushEntries,
  smsEntries,
  viewEntries,
} from "./outgoing.js";
import { publicArticles } from "./pages/articles.js";
import { CUSTOM_PROPS, customPageStub, customSectionStub } from "./pages/custom.js";
import { activityModule, hasInspector } from "./pages/data.js";
import { documentReader, viewRoute } from "./pages/document.js";
import { PAGE_GENERATORS, pageRoutes } from "./pages/index.js";
import { siteModule } from "./pages/landing.js";
import { privacyFacts, privacyFingerprint } from "./pages/legal.js";
import { indexRoute, pagesModule, robotsRoute, rootRoute, sitemapRoute } from "./pages/root.js";
import {
  payLinkRoute,
  paymentRoutes,
  paymentsFunctions,
  paymentsServerModule,
} from "./payments.js";
import { manifest, pushModule, SERVICE_WORKER, smsModule } from "./push.js";
import { reviewed, reviewRolesModule, reviewServerModule } from "./review.js";
import { schemaModule, seedModule } from "./schema.js";
import {
  dataKey,
  dropUnused,
  type GenContext,
  type GeneratedFile,
  type GenerateOptions,
  HEADER,
  literal,
  names,
  type SectionGenerator,
  standardActions,
  type Texts,
  texts,
  userFields,
} from "./shared.js";
import { smokeTests } from "./smoke.js";
import { splitActionModule, splitActionServer } from "./split.js";
import { STACK_PROFILE } from "./stack.js";
import { TEMPLATES } from "./templates.gen.js";
import { themeCss, themeOf } from "./themes.js";
import { timersModule } from "./timers.js";
import { rolesModule, usersReadme, usersServerModule, usersTestSource } from "./users.js";

const SCAFFOLD = new Set([
  "pnpm-workspace.yaml",
  ".gitignore",
  ".dockerignore",
  "CLAUDE.md",
  ".mcp.json",
]);

/** The kit's words, one file per language (docs/design/language.md). */
const WORDS_DIR = "src/kit/words/";
const WORDS_FILE = "src/kit/words.ts";

const WORDS_IMPORT = 'import { w } from "#/kit/words";\n';
/**
 * A generated file imports the words where it says one; a module whose fields have no message
 * to give (no required text, no email) would import them unused, which the app's type check
 * refuses.
 */
function wordsIfUsed(content: string): string {
  if (!content.includes(WORDS_IMPORT)) return content;
  return /\bw\./.test(content.replace(WORDS_IMPORT, ""))
    ? content
    : content.replace(WORDS_IMPORT, "");
}

/**
 * Each privacy page's review (legal-page.md §6.4): the fingerprint of its facts now, the review
 * the content file records, and whether that review is of these facts. For validate, Studio and
 * the hosted service's publish card.
 */
export function privacyReviews(
  spec: SpecIR,
  options: GenerateOptions,
): {
  page: string;
  facts: string;
  reviewed?: { facts: string; on: string };
  state: "reviewed" | "changed" | "never";
  /** What the page describes now, as the files give it: what is compared with the reviewed. */
  described: Record<string, unknown>;
}[] {
  const ctx: GenContext = {
    ir: spec,
    t: texts(options.content ?? emptyContent()),
    auth: options.auth,
    ux: options.ux ?? emptyUx(),
    options,
  };
  return spec.pages.flatMap((page) => {
    if (page.pattern.kind !== "legal") return [];
    const legal = page as Parameters<typeof privacyFingerprint>[0];
    const facts = privacyFingerprint(legal, ctx);
    const described = JSON.parse(JSON.stringify(privacyFacts(legal, ctx))) as Record<
      string,
      unknown
    >;
    const reviewed = ctx.t.privacy(page.id).reviewed;
    const state = !reviewed ? "never" : reviewed.facts === facts ? "reviewed" : "changed";
    return [{ page: page.id, facts, ...(reviewed ? { reviewed } : {}), state, described }];
  });
}

/** Generates a complete TanStack Start app from the IR. Pure and deterministic. */
/** The app's name as a package, an image and a volume are named: letters, digits and hyphens. */
const appSlug = (ir: SpecIR) => kebab(ir.app.name.replace(/[^A-Za-z0-9 -]/g, "")) || "app";

export function generateApp(spec: SpecIR, options: GenerateOptions): GeneratedFile[] {
  // Every caller, not only the CLI: a map that is not valid is refused before anything is written.
  const mapProblem = options.map && mapProblemOf(options.map);
  if (mapProblem) throw new Error(`smithable.context.yml: ${mapProblem}`);
  // Push and texts go to people who sign in (notifications.md §4, §5): without sign-in an entry
  // keeps its other channels, and one that only pushed or texted is left out.
  const ir =
    options.auth && hasSignIn(options.auth)
      ? spec
      : {
          ...spec,
          outgoing: spec.outgoing.flatMap((o) => {
            if (!o.channels) return [o];
            const channels = o.channels.filter((c) => c === "mail");
            return channels.length ? [{ ...o, channels, to: "mail" }] : [];
          }),
        };
  const ctx: GenContext = {
    ir,
    t: texts(options.content ?? emptyContent()),
    auth: options.auth,
    ux: options.ux ?? emptyUx(),
    options,
  };
  const kits = SECTION_GENERATORS.flatMap((g) => g.kit ?? []);
  // The kit: every file, but a part's own only when the app uses that part, and of the words
  // (src/kit/words/<language>.ts) only the app's language, as src/kit/words.ts.
  const files: GeneratedFile[] = Object.entries(TEMPLATES)
    .filter(([path]) => !path.startsWith(WORDS_DIR) && path !== WORDS_FILE)
    // A file two parts share comes with either of them.
    .filter(([path]) => {
      const parts = kits.filter((k) => k.files.includes(path));
      return !parts.length || parts.some((k) => k.used(ctx));
    })
    .map(([path, content]) => ({
      path,
      content: path === FORMATS_FILE ? formatsFile(ir, ctx.options.content?.language) : content,
      zone: SCAFFOLD.has(path) ? "scaffold" : "kit",
    }));
  const content = ctx.options.content;
  files.push(
    ...wordsFiles(
      [content?.language ?? "en", ...(content?.languages ?? [])],
      // Each other language's texts by the app's own (languages.md §4).
      Object.fromEntries(
        (content?.languages ?? []).flatMap((language) => {
          const said = content?.translations?.[language];
          return content && said ? [[language, translationMap(content, said, ir).texts]] : [];
        }),
      ),
    ),
  );
  for (const generator of SECTION_GENERATORS)
    files.push(...generator.files(ctx).map((f) => ({ ...f, content: wordsIfUsed(f.content) })));
  for (const file of files)
    if (file.zone === "generated") file.content = pagesImported(file.content);
  // A generated server module imports what its owner's kind may need (support-portal-path.md §2)
  // and keeps what its body names, so the app's type-check stays clean.
  for (const file of files)
    if (file.zone === "generated" && /\.tsx?$/.test(file.path))
      file.content = dropUnused(file.content, ["personOf", "addressOf", "addressOwner", "fits"]);
  if (content?.languages?.length) translatedApp(files, ctx);
  if (files.some((f) => f.path === "src/lib/auth.ts")) personTime(files);
  // Two parts writing one generated path would leave whichever came last, and the record of what was
  // written could name the other: a model named like one of the app's own files says so instead.
  const seen = new Set<string>();
  for (const file of files.filter((f) => f.zone === "generated")) {
    if (seen.has(file.path)) {
      const models = ir.models.filter((m) =>
        file.path.startsWith(`src/generated/${kebab(m.name)}.`),
      );
      throw new Error(
        models.length > 1
          ? `The models ${models.map((m) => m.name).join(" and ")} would both write ${file.path}: give one another name.`
          : models[0]
            ? `The model ${models[0].name} would write ${file.path}, which the app itself uses: give the model another name.`
            : `Two parts of the app would write ${file.path}.`,
      );
    }
    seen.add(file.path);
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const PAGES_IMPORT = /^import \{ ([^}]*) \} from "#\/generated\/pages";$/m;

/** A file that reads a page's words (`pageUi`, `pageHead`) imports them from src/generated/pages.ts. */
function pagesImported(content: string): string {
  const used = ["pageUi", "pageHead"].filter((name) => new RegExp(`\\b${name}\\b`).test(content));
  if (!used.length || content.includes("export const pageUi")) return content;
  const line = content.match(PAGES_IMPORT);
  if (!line)
    return content.replace(
      /^import /m,
      `import { ${used.join(", ")} } from "#/generated/pages";\nimport `,
    );
  const names = (line[1] as string).split(", ");
  const all = [...names, ...used.filter((name) => !names.includes(name))];
  return content.replace(PAGES_IMPORT, `import { ${all.join(", ")} } from "#/generated/pages";`);
}

/** Whether a file's imports from the kit's words name tx (one import a line, as generated). */
const importsTx = (content: string) =>
  content.split("\n").some(
    (line) =>
      line.startsWith("import {") &&
      line.endsWith('} from "#/kit/words";') &&
      line
        .slice(8, line.indexOf("}"))
        .split(",")
        .some((name) => name.trim() === "tx"),
  );

/**
 * A person's own time zone and clock (A 220): the save, checked against the runtime's zones and
 * the two clocks, and each page rendered as the person's browser will show it.
 */
function personTime(files: { path: string; content: string; zone: string }[]): void {
  files.push({
    path: "src/generated/my-time.ts",
    content: `${HEADER}import { createServerFn } from "@tanstack/react-start";
import { eq } from "drizzle-orm";
import { db } from "#/db";
import { user } from "#/db/schema";
import type { Person } from "#/kit/time-text";
import { currentViewer } from "#/lib/viewer.server";

function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Keeps a signed-in person's own time zone and clock; nothing else reads them for records. */
export const saveMyTime = createServerFn({ method: "POST" })
  .validator((data: Person): Person => {
    if (data.zone !== undefined && (typeof data.zone !== "string" || !knownZone(data.zone)))
      throw new Error("Unknown time zone.");
    if (data.clock !== undefined && data.clock !== "12h" && data.clock !== "24h")
      throw new Error("Unknown clock.");
    return { zone: data.zone, clock: data.clock };
  })
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    if (!viewer || viewer.id.startsWith("key:")) return;
    db.update(user)
      .set({ timezone: data.zone ?? null, clock: data.clock ?? null })
      .where(eq(user.id, viewer.id))
      .run();
  });
`,
    zone: "generated",
  });
  const start = files.find((f) => f.path === "src/start.ts");
  if (!start) return;
  const middleware = `/** Each page as the person who asks reads it: their own time zone and clock (A 220). */
const personTime = createMiddleware().server(({ request, next }) =>
  inPersonTime(request, async () => (await next()).response, async () => {
    const person = (await auth.api.getSession({ headers: request.headers }))?.user;
    return person
      ? {
          ...(person.timezone ? { zone: person.timezone } : {}),
          ...(person.clock === "12h" || person.clock === "24h" ? { clock: person.clock } : {}),
        }
      : undefined;
  }),
);

/**
 * Server functions are what`;
  start.content = start.content
    .split("/**\n * Server functions are what")
    .join(middleware)
    .split("requestMiddleware: [trace,")
    .join("requestMiddleware: [trace, personTime,")
    .split('import { traced } from "#/kit/trace.server";')
    .join(`import { inPersonTime } from "#/kit/person-time.server";
${start.content.includes('from "#/lib/auth"') ? "" : 'import { auth } from "#/lib/auth";\n'}import { traced } from "#/kit/trace.server";`);
}

/**
 * An app in several languages (languages.md §3): which they are and the public pages' addresses
 * (src/generated/languages.ts); the router reading a public page's language from the address's
 * prefix and writing it into the links; each request on the server answered in its page's.
 */
function translatedApp(files: GeneratedFile[], { ir, auth, options }: GenContext): void {
  // A generated file that reads a text in the page's language imports tx.
  for (const file of files)
    if (file.zone === "generated" && /\btx\(/.test(file.content) && !importsTx(file.content))
      file.content = file.content.replace(
        /^import /m,
        'import { tx } from "#/kit/words";\nimport ',
      );
  const content = options.content as NonNullable<GenerateOptions["content"]>;
  const publicRoutes = ir.pages.filter((p) => auth.public.pages.includes(p.id)).map((p) => p.route);
  files.push({
    path: "src/generated/languages.ts",
    content: `${HEADER}import type { Offered } from "#/kit/language";

/** The app's languages, and the pages whose address names one (/sv/…). */
export const OFFERED: Offered = ${JSON.stringify({ main: content.language, others: content.languages, public: [...new Set(publicRoutes)].sort() })};
`,
    zone: "generated",
  });
  const swap = (path: string, edits: [string | RegExp, string][]) => {
    const file = files.find((f) => f.path === path);
    if (file) for (const [from, to] of edits) file.content = file.content.replace(from, to);
  };
  swap("src/router.tsx", [
    [
      'import { routeTree } from "./routeTree.gen";',
      `import { OFFERED } from "#/generated/languages";
import { fromPath, isPublic, LANGUAGE_COOKIE, languageOf } from "#/kit/language";
import { language, languageFrom } from "#/kit/words";
import { routeTree } from "./routeTree.gen";

// In the browser the page's language is the address's (a public page) or the person's choice;
// on the server each request sets its own (src/kit/language.server.ts).
let shown = OFFERED.main;
if (typeof document !== "undefined") languageFrom(() => shown);`,
    ],
    [
      "    ssr: ssrOptions(),",
      `    ssr: ssrOptions(),
    // /sv/menu is the menu in Swedish: the routes never see the prefix, and the links get it
    // back on a public page shown in another language (docs/design/languages.md §3).
    rewrite: {
      input: ({ url }) => {
        if (typeof document !== "undefined") {
          shown = languageOf(url.pathname, document.cookie, OFFERED);
          // A public page whose address names a language is the choice the sign-in and the
          // signed-in pages keep; one in the app's own says nothing (the switch says it).
          if (shown !== OFFERED.main && isPublic(fromPath(url.pathname, OFFERED).path, OFFERED))
            document.cookie = \`\${LANGUAGE_COOKIE}=\${shown}; path=/; max-age=31536000; samesite=lax\`;
        }
        url.pathname = fromPath(url.pathname, OFFERED).path;
        return url;
      },
      output: ({ url }) => {
        const now = language();
        if (now !== OFFERED.main && isPublic(url.pathname, OFFERED))
          url.pathname = \`/\${now}\${url.pathname === "/" ? "" : url.pathname}\`;
        return url;
      },
    },`,
    ],
  ]);
  // The person's own language (languages.md §3.2), kept with them: chosen with the switch on a
  // signed-in page, or the page they signed up from; a new browser of theirs starts in it.
  const signIn = files.some((f) => f.path === "src/lib/auth.ts");
  if (signIn) {
    swap("src/db/schema.ts", [
      ["  image: text(),\n  role:", "  image: text(),\n  language: text(),\n  role:"],
    ]);
    swap("src/lib/auth.ts", [
      [
        'role: { type: "string", required: true,',
        'language: { type: "string", required: false, input: false },\n      role: { type: "string", required: true,',
      ],
      [
        "return { data: { ...newUser, role:",
        "return { data: { ...newUser, language: OFFERED.others.includes(language()) ? language() : null, role:",
      ],
      [
        /^import /m,
        'import { OFFERED } from "#/generated/languages";\nimport { language } from "#/kit/words";\nimport ',
      ],
    ]);
  }
  // A mail to a user is in their language; one to an address that is no one's in the page's.
  swap("src/generated/outgoing.server.ts", [
    [
      "select({ id: schema.user.id, email: schema.user.email })",
      "select({ id: schema.user.id, email: schema.user.email, language: schema.user.language })",
    ],
    [
      "    const shown = SHOWN[model]?.(tx, record);\n    if (!shown || !entry.to) continue;\n",
      `    if (!entry.to) continue;
    const groups = new Map<string, Recipient[]>();
    for (const person of entry.to(tx, record)) {
      const spoken = person.language || language();
      groups.set(spoken, [...(groups.get(spoken) ?? []), person]);
    }
    for (const [spoken, to] of groups)
      speaking(spoken, () => {
    const shown = SHOWN[model]?.(tx, record);
    if (!shown) return;
`,
    ],
    // The recipients are the group's (above), never none; the mail and the push are sent inside
    // its language. A `continue` would now be inside the callback.
    [
      "    // Whom it goes to, first: with nobody to send to, a value that cannot be worked out refuses nothing.\n    const to = entry.to(tx, record);\n    if (!to.length) continue;\n",
      "",
    ],
    [
      /(\n {4}(?:if \(entry\.mail !== false\) )?queueMail\(tx, viewer, happening, to, entry\.when === "created"\);)/,
      "$1\n      });",
    ],
    [
      /^import /m,
      'import { speaking } from "#/kit/language.server";\nimport { language } from "#/kit/words";\nimport ',
    ],
  ]);
  files.push({
    path: "src/generated/my-language.ts",
    content: signIn
      ? `${HEADER}import { createServerFn } from "@tanstack/react-start";
import { eq } from "drizzle-orm";
import { db } from "#/db";
import { user } from "#/db/schema";
import { OFFERED } from "#/generated/languages";
import { currentViewer } from "#/lib/viewer.server";

/** Keeps the language a signed-in person chose with the switch: their pages and mails are in it. */
export const saveLanguage = createServerFn({ method: "POST" })
  .validator((data: unknown) => String(data))
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    if (!viewer || viewer.id.startsWith("key:")) return;
    if (data !== OFFERED.main && !OFFERED.others.includes(data)) return;
    db.update(user)
      .set({ language: data === OFFERED.main ? null : data })
      .where(eq(user.id, viewer.id))
      .run();
  });
`
      : `${HEADER}/** An app without sign-in keeps no one's language: the switch's cookie is the choice. */
export async function saveLanguage(_: { data: string }): Promise<void> {}
`,
    zone: "generated",
  });
  swap("src/start.ts", [
    [
      'import { traced } from "#/kit/trace.server";',
      `import { OFFERED } from "#/generated/languages";
import { inLanguage } from "#/kit/language.server";${signIn ? '\nimport { auth } from "#/lib/auth";' : ""}
import { traced } from "#/kit/trace.server";`,
    ],
    [
      "/**\n * Server functions are what",
      `/** Each request in its page's language: the address's prefix, else the person's choice. */
const language = createMiddleware().server(({ request, next }) =>
  inLanguage(request, OFFERED, async () => (await next()).response${
    signIn
      ? ", async () =>\n    (await auth.api.getSession({ headers: request.headers }))?.user.language"
      : ""
  }),
);

/**
 * Server functions are what`,
    ],
    ["requestMiddleware: [trace, ownPages]", "requestMiddleware: [trace, language, ownPages]"],
  ]);
}

const FORMATS_FILE = "src/kit/formats.ts";

/** src/kit/formats.ts with the app's own date order, first day and numbers (formats.md §4). */
function formatsFile(ir: SpecIR, language = "en"): string {
  const { date, week, numbers } = formatsOf(ir.app, language);
  return (TEMPLATES[FORMATS_FILE] as string).replace(
    '} = { date: "day-month", week: "monday", numbers: "point" };',
    `} = { date: "${date.value}", week: "${week.value}", numbers: "${numbers.value}" };`,
  );
}

/**
 * The kit's words in the app's languages (docs/design/languages.md §4), the first the app's
 * own: a file per language, and src/kit/words.ts choosing among them at run time.
 */
function wordsFiles(
  languages: string[],
  texts: Record<string, Record<string, string>> = {},
): GeneratedFile[] {
  const [main = "en"] = languages;
  const files = languages.map((language): GeneratedFile => {
    const words = TEMPLATES[`${WORDS_DIR}${language}.ts`];
    if (!words) throw new Error(`The kit has no words for the language "${language}".`);
    // Another language's file is checked against English (`satisfies Words`); without English
    // beside it in the app, it stands on its own.
    const own = languages.includes("en")
      ? words
      : words
          .replace(/^import type \{ Words \} from "\.\/en";\n\n?/m, "")
          .replace(/\} satisfies Words;\n$/, "};\n");
    return { path: `${WORDS_DIR}${language}.ts`, content: own, zone: "kit" };
  });
  const chooser = (TEMPLATES[WORDS_FILE] as string)
    .replace(
      'import { w as en } from "./words/en";',
      languages.map((l) => `import { w as ${l} } from "./words/${l}";`).join("\n"),
    )
    .replace("export type Words = typeof en;", `export type Words = typeof ${main};`)
    .replace(
      "const BY: Record<string, Words> = { en };",
      `const BY: Record<string, Words> = { ${languages.join(", ")} };`,
    )
    .replace('const MAIN = "en";', `const MAIN = ${JSON.stringify(main)};`)
    .replace(
      "const TEXTS: Record<string, Record<string, string>> = {};",
      `const TEXTS: Record<string, Record<string, string>> = ${JSON.stringify(texts, null, 2)};`,
    );
  return [...files, { path: WORDS_FILE, content: chooser, zone: "kit" }];
}

/** Whether a model has a Markdown field (an action's input is a plain text box). */
const hasMarkdown = (ir: SpecIR) => ir.models.some((m) => m.fields.some(isMarkdown));
const hasUploads = (ir: SpecIR) => ir.models.some((m) => m.fields.some(isUpload));

/**
 * src/generated/uploads.ts: each picture and document field by the model's and the field's
 * names in an address, with its kind and the data function and access the file routes check
 * through.
 */
function uploadsModule(ir: SpecIR, t: Texts): string {
  const models = ir.models.filter((m) => m.fields.some(isUpload));
  const entries = models.map((model) => {
    const n = names(model, t);
    const fields = model.fields
      .filter(isUpload)
      .map(
        (f) =>
          `    ${JSON.stringify(f.name)}: { kind: "${storesFiles(f) ? "file" : "picture"}", data: ${n.data}, access: ${n.access}, key: ${JSON.stringify(dataKey(f))} },`,
      );
    return `  ${JSON.stringify(kebab(model.name))}: {\n${fields.join("\n")}\n  },`;
  });
  return `${HEADER}// The records' pictures and documents: which data function and access each one goes through (src/routes/files/).
import type { ModelAccess, Viewer } from "#/kit/access";
${models.map((m) => `import { ${names(m, t).access}, ${names(m, t).data} } from "./${kebab(m.name)}.server";`).join("\n")}

export interface UploadField {
  kind: "picture" | "file";
  data: { get(viewer: Viewer | null, id: number): Promise<unknown>; uses(file: string): boolean };
  access: ModelAccess;
  /** The field's key in a record. */
  key: string;
}

export const UPLOADS: Record<string, Record<string, UploadField>> = {
${entries.join("\n")}
};
`;
}

function packageJson(ir: SpecIR, packages: Record<string, string> = {}): string {
  const pkg = {
    name: appSlug(ir),
    private: true,
    type: "module",
    packageManager: STACK_PROFILE.packageManager,
    imports: { "#/*": "./src/*" },
    scripts: {
      dev: "vite dev --port 3000",
      build: "vite build",
      start: "node server.mjs",
      typecheck: "tsc",
      test: "vitest run",
      "test:smoke": "playwright test",
      routes: "tsr generate",
      "db:generate": "drizzle-kit generate",
      "db:seed": "tsx src/db/seed.ts",
      "db:studio": "drizzle-kit studio",
    },
    // The same for every app of a stack profile, whatever the app uses (sign-in, a Markdown
    // field, its theme's font): a change to the app then never changes what must be installed,
    // so nothing has to be fetched for it (a hosted workspace has no way to). What an app does
    // not import is not in its build. Only the owner's own packages (setPackage) differ.
    dependencies: Object.fromEntries(
      Object.entries({
        ...STACK_PROFILE.dependencies,
        ...STACK_PROFILE.fonts,
        ...STACK_PROFILE.markdown,
        ...STACK_PROFILE.maps,
        ...packages,
      }).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    devDependencies: STACK_PROFILE.devDependencies,
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** The local map cuts the app's contact sections draw, once per digest; none when a frame is named. */
function localCuts(ux: UxIR, options: GenerateOptions): { cut: MapCut; data: string }[] {
  if (options.map) return [];
  const found = new Map<string, { cut: MapCut; data: string }>();
  for (const { page, section } of mapSections(ux)) {
    const local = options.mapCuts?.[`${page}/${section}`];
    // The digest names the file, so it must be these bytes', and they must be drawable.
    if (local && drawableCut(local)) found.set(local.cut.sha256, local);
  }
  return [...found.values()].sort((a, b) => (a.cut.sha256 < b.cut.sha256 ? -1 : 1));
}

function smithableLock(ir: SpecIR, options: GenerateOptions): string {
  const lock = {
    smithable: options.smithableVersion,
    ...(options.kitRevision ? { kitRevision: options.kitRevision } : {}),
    spec: ir.specVersion,
    adapter: "tanstack",
    stackProfile: STACK_PROFILE.id,
  };
  return `${JSON.stringify(lock, null, 2)}\n`;
}

function appModule(ir: SpecIR): string {
  const app = {
    name: ir.app.name,
    currency: ir.app.currency ?? "EUR",
    ...(ir.app.timezone ? { timeZone: ir.app.timezone } : {}),
  };
  return `${HEADER}import type { AppUi } from "#/kit/model";

export const app: AppUi = ${literal(app)};
`;
}

/**
 * The app's tile (app-logo.md §0): its one or two initials on the theme's light-mode primary, a
 * fifth of the side round at the corners. One palette for both modes: a favicon cannot follow the
 * mode a visitor picks inside the app. Its letters take their direction from themselves, so two
 * right-to-left initials stand in their own order; a name with no letter gives the tile alone.
 */
export function favicon(
  ir: SpecIR,
  options: Pick<GenerateOptions, "ux" | "themes" | "content">,
): string {
  const { light } = resolveLook(options.ux ?? emptyUx(), options.themes).tokens;
  const letters = appInitials(ir.app.name, options.content?.initials).replace(
    /[&<>]/g,
    (c) => `&#${c.charCodeAt(0)};`,
  );
  const two = [...letters.matchAll(/[\p{L}\p{N}]\p{M}*/gu)].length > 1;
  const text = letters
    ? `\n  <text x="16" y="${two ? 21 : 22}" text-anchor="middle" style="unicode-bidi:plaintext" font-family="system-ui, sans-serif" font-size="${two ? 14 : 18}" font-weight="700" fill="${hexOf(light["primary-foreground"])}">${letters}</text>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="6.4" fill="${hexOf(light.primary)}"/>${text}
</svg>
`;
}

// ── README ───────────────────────────────────────────────────────────────────

/**
 * The app's README. After \`smithable detach\` the project is an ordinary one, and its README
 * says nothing about Smithable.
 */
export function readme(ir: SpecIR, detached = false, auth?: AuthIR): string {
  // A command line the reader copies: letters, digits and hyphens only, as the package name is.
  const name = appSlug(ir);
  const origin = detached
    ? "A [TanStack Start](https://tanstack.com/start) app with [Drizzle](https://orm.drizzle.team) and SQLite."
    : "A [TanStack Start](https://tanstack.com/start) app with [Drizzle](https://orm.drizzle.team) and SQLite, generated by Smithable from `smithable.yml`.";
  const structure = detached
    ? `| Path | What it is |
|---|---|
| \`src/db/schema.ts\` | The database tables (Drizzle). After changing it, run \`pnpm db:generate\` for a migration |
| \`src/routes/\` | Pages and endpoints (TanStack Router file routes). \`pnpm routes\` updates the route tree |
| \`src/generated/\` | Per-model code: what forms and tables show, validation, server functions, formulas |
| \`src/kit/\`, \`src/components/ui/\` | Generic table, form, layout and UI components |
| \`src/custom/\` | Custom actions, queries and pages, and \`hooks.ts\`: what happens after records change, and once a day |
| \`drizzle/\` | Database migrations, applied when the app starts |
`
    : `| Path | Owner | What it is |
|---|---|---|
| \`smithable.yml\` | You | What the app does. Smithable regenerates the code from it |
| \`src/generated/\`, \`src/db/schema.ts\`, \`src/db/seed.ts\`, generated routes | Smithable | Regenerated on every change. Files start with a "Generated by Smithable" comment |
| \`src/kit/\`, \`src/components/ui/\` | Smithable | Generic, readable building blocks, updated with Smithable. Copy one into \`src/custom/\` to change it |
| \`src/custom/\` | You | Your own code: actions, queries, custom pages, and \`hooks.ts\` (what happens after records change, and once a day). Smithable never overwrites it |
| \`AGENTS.md\` | Smithable | How AI coding agents should work on the app: through Smithable's MCP tools |
| \`drizzle/\` | History | Database migrations. Never rewritten once created |

The app has no dependency on Smithable: it builds and runs with the ordinary tools above.
`;
  return `# ${ir.app.name}
${ir.app.description ? `\n${ir.app.description}\n` : ""}
${origin}

## Run it

\`\`\`sh
pnpm install
pnpm db:seed    # optional: sample data
pnpm dev        # http://localhost:3000
pnpm test       # tests
\`\`\`

Build and run a container (data is kept in the \`/data\` volume):

\`\`\`sh
docker build -t ${name} .
docker run -p 3000:3000 -v ${name}-data:/data ${name}
\`\`\`

${auth ? signInReadme(ir, auth) : ""}${auth && hasInvitations(ir, auth) ? usersReadme(ir, auth, detached) : ""}${mailReadme(ir, auth)}${limitsReadme(ir, auth)}${stylesReadme()}${licensesReadme()}
## Project structure

${structure}`;
}

/** What the app owner may do with the app, and the notices it carries, for the README. */
function licensesReadme(): string {
  return `## Licenses

The app's code is yours: the app kit (\`src/kit/\`) comes under the Zero-Clause BSD license, which asks nothing of you, and the generated code carries no license of its own. The components in \`src/components/ui/\` are shadcn/ui's (MIT); their notice is in \`LICENSES/shadcn-ui.txt\` and travels with the container image. Libraries from npm keep their own licenses in \`node_modules/\`.

`;
}

/** How often one may write, for the README. */
function limitsReadme(ir: SpecIR, auth?: AuthIR): string {
  if (!ir.models.length) return "";
  const signIn = auth && hasSignIn(auth);
  return `## Limits

${signIn ? "A signed-in person may make 60 changes a minute, a visitor 10 a minute per address" : "A visitor may make 10 changes a minute per address"}${signIn && hasInvitations(ir, auth) ? ", and an administrator may send 20 invitations an hour" : ""}; beyond that a change is refused with "Too many changes in a short time" until the minute is over. The numbers are in \`src/kit/limit.ts\` (\`LIMITS\`), counted in memory by the running process${signIn ? "; sign-in attempts are limited by Better Auth itself (3 per 10 seconds)" : ""}. Behind a proxy that sets \`X-Forwarded-For\`, the address is the one the proxy saw; an IPv6 address counts by its /64, the block one subscriber is given. When the strangers' counts fill up (50,000), those counted once make room first, and signed-in people are counted apart. A request may carry at most 1 MB (a picture's limit too), said by its \`Content-Length\`: more is refused with 413, and a body without a length with 411 (\`MAX_BODY\` in \`server.mjs\`).

`;
}

/** The hooks custom styles may rely on, for the README (docs/design/look.md §2). */
function stylesReadme(): string {
  return `## Custom styles

Your own CSS goes in \`src/custom/styles.css\`, which is never overwritten and wins over the kit's styles. Rely on these attributes, not on class names or the order of elements; they name what a part is, and a value is removed only in a major version:

| Attribute | On | Values |
|---|---|---|
| \`data-page\` | \`<body>\` | the page's name in the spec, e.g. \`customers\`, \`home\` |
| \`data-kit\` | a kit component's root | \`app-shell\`, \`nav\`, \`model-table\`, \`model-form\`, \`field\`, \`search-box\`, \`dashboard\`, \`tile\`, \`calendar\`, \`reserve\`, \`landing\`, \`section\`, \`users\`, \`sign-in\`, \`onboarding\` |
| \`data-part\` | inside a component | \`header\`, \`title\`, \`actions\`, \`row\`, \`cell\`, \`label\`, \`input\`, \`help\`, \`error\`, \`empty\`, \`footer\` |
| \`data-field\` | a field's wrapper, input and table cells | the field's name |
| \`data-section\` | a landing section | its name, e.g. \`hero\` |
| \`data-tone\` | a badge | \`neutral\`, \`success\`, \`warning\`, \`danger\` |

For example \`[data-kit="model-form"] [data-part="actions"] { justify-content: flex-start; }\`. The theme's colors are CSS variables (\`var(--primary)\`, see \`src/theme.css\`), and Tailwind's \`@apply\` works in the file too.

`;
}

/** How the app sends mail, for the README. */
function mailReadme(ir: SpecIR, auth?: AuthIR): string {
  return `## Mail

Hooks (\`src/custom/hooks.ts\`) and custom code send mail with \`sendMail\` from \`src/kit/mail.ts\`. It reads SMTP settings from the environment: \`SMTP_URL\` (\`smtp://user:password@host:587\`, or \`smtps://\` for TLS from the start) or \`SMTP_HOST\`, \`SMTP_PORT\`, \`SMTP_USER\` and \`SMTP_PASSWORD\`, plus \`MAIL_FROM\` (the sender). Any provider works; give its SPF, DKIM and DMARC records to the sender's domain so the mail arrives. Without settings nothing is sent: mails are written to \`data/mail/outbox\` as \`.eml\` files, which is what development and tests look at. \`MAIL_MODE=outbox\` keeps them there with settings too; started with \`MAIL_MODE\` (\`outbox\`, \`testers\` where the mail server lets only testers through, or \`all\`), the app says on Import what happens to the addresses in a file.${auth && pushEntries(ir, auth).length ? "\n\nBrowser push (`to: push`) needs no settings: the app makes a key pair at its first start and keeps it with its data, so a backup keeps everyone's subscriptions. To give your own, set `PUSH_VAPID_PUBLIC_KEY` and `PUSH_VAPID_PRIVATE_KEY` (and `PUSH_VAPID_SUBJECT`, the contact the push services may write to; `MAIL_FROM` otherwise). A new pair ends every subscription: people turn notifications on again under their name." : ""}${auth && smsEntries(ir, auth).length ? "\n\nTexts (`to: sms`) go through your SMS provider: `SMS_PROVIDER` (`46elks`), `SMS_KEY`, `SMS_SECRET` and `SMS_FROM` (the sender name or number). `SMS_MAX_PER_DAY` caps the texts a day (50 unless set), and each number gets at most ten a day. Each text costs you at your provider. Without settings nothing is sent: texts are written to `data/sms/outbox`, as mails are. A text the provider may have taken (no answer) is not sent again by itself; Send again on the activity page is a person's choice." : ""}${ir.payments.length ? "\n\nPayments are made on the payment provider's own page (`payments: { provider: … }` in `smithable.context.yml`). Its keys are settings, never in a file of the project: `PAYMENTS_SECRET_KEY`, `PAYMENTS_WEBHOOK_SECRET` (where the provider signs its calls with a secret of its own) and `PAYMENTS_PUBLIC_KEY` (where it has one). The provider calls the app at `/incoming/payments-<provider>`, and sends the payer back to the app's own address (`BETTER_AUTH_URL`). With Stripe, add that address as a webhook endpoint with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `refund.updated`, `refund.failed` and `charge.dispute.created`, and set its signing secret (`whsec_…`) as `PAYMENTS_WEBHOOK_SECRET`. With Mollie, nothing is to set there: each payment names the address itself, which must be reachable on the internet (https). `PAYMENTS_HOLD_MINUTES` (30 unless set) is how long a place paid to be made waits for its payment. In development the fake provider stands in, with a page of the app's own and no money; outside development it runs only with `PAYMENTS_FAKE=on` (a preview, where it also stands in for Stripe or Mollie while their keys are not set), never in a release that takes real payments." : ""}

`;
}

export { actionNames } from "./actions.js";
export { customPageFromEdit, customPageSource } from "./pages/custom.js";

export type { GeneratedFile, GenerateOptions, Zone } from "./shared.js";
export {
  dataKey,
  indexPath,
  join,
  names,
  storedFields,
  tableNames,
  texts,
} from "./shared.js";

const generated = (path: string, content: string): GeneratedFile => ({
  path,
  content,
  zone: "generated",
});
/** Created once; its code belongs to the project from then on. */
/** src/custom/styles.css as it starts: a comment and nothing that changes the app. */
const CUSTOM_STYLES = `/* Your own styles for this app. This file is never overwritten.
   Style the kit's parts through their data-* hooks (listed in the README) and the theme's
   variables, for example:

   [data-kit="model-form"] [data-part="actions"] { justify-content: flex-start; }
   [data-page="home"] [data-section="hero"] { min-height: 70vh; }
*/
`;

const custom = (path: string, content: string): GeneratedFile => ({
  path,
  content,
  zone: "custom",
});

/** Each part of the spec's files, in the order of the spec's sections. */
const SECTION_GENERATORS: SectionGenerator[] = [
  {
    // The app as a whole: its package, theme, lock, README, root route, pages and smoke tests.
    key: "app",
    files: ({ ir, t, auth, ux, options }) => [
      generated("package.json", packageJson(ir, options.packages)),
      generated("src/theme.css", themeCss(ux, options.themes)),
      // The app's own styles, on the kit's data-* hooks (see the README); created once.
      custom("src/custom/styles.css", CUSTOM_STYLES),
      generated("smithable.lock", smithableLock(ir, options)),
      generated("README.md", readme(ir, false, auth)),
      generated("public/favicon.svg", favicon(ir, options)),
      // Each local map's data, served from the app under its digest (contact-map.md §4).
      ...localCuts(ux, options).map(({ cut, data }) =>
        generated(`public/maps/${cut.sha256}.json`, data),
      ),
      // Browser push (notifications.md §4): the worker, the manifest and the server functions.
      ...(pushEntries(ir, auth).length
        ? [
            generated("public/sw.js", SERVICE_WORKER),
            generated("public/manifest.webmanifest", manifest(ir, options.content)),
            generated("src/generated/push.ts", pushModule(ir, auth)),
          ]
        : []),
      // Texts (notifications.md §5): the server functions of the person's number and choices.
      ...(smsEntries(ir, auth).length
        ? [generated("src/generated/sms.ts", smsModule(ir, auth))]
        : []),
      // Payments (payments.md §4): the app's part of the flow, its pages, the provider's address.
      ...(ir.payments.length
        ? [
            generated(
              "src/generated/payments.server.ts",
              paymentsServerModule(ir, options.paymentProvider ?? "fake"),
            ),
            generated(
              "src/generated/payments.ts",
              paymentsFunctions(ir, t, payEntries(ir, options.content).length > 0),
            ),
            ...paymentRoutes(options.paymentProvider ?? "fake").map((r) =>
              generated(r.path, r.content),
            ),
          ]
        : []),
      generated("src/generated/app.ts", appModule(ir)),
      // Always: a page or section of your own keeps its file after it leaves the spec.
      generated("src/generated/custom.ts", CUSTOM_PROPS),
      generated("src/generated/pages.ts", pagesModule(ir, t, auth)),
      // The public site's menu and contact details, for its landing pages and public blogs.
      ...(hasSite(ir, auth, ux)
        ? [generated("src/generated/site.ts", siteModule(ir, t, auth, ux))]
        : []),
      generated("src/lib/viewer.server.ts", viewerModule(auth)),
      // The activity's lines as people read them, for the Activity page and a dashboard's latest
      // changes: the log is kept wherever people sign in.
      ...(hasSignIn(auth)
        ? [
            generated(
              "src/generated/activity.server.ts",
              activityModule({ ir, t }, hasKeys(ir, auth)),
            ),
          ]
        : []),
      ...(ir.outgoing.length
        ? [
            generated(
              "src/generated/outgoing.server.ts",
              outgoingModule(ir, t, ux, options.content),
            ),
          ]
        : []),
      // The map provider's key, from the server's setting when a visitor asks for the map.
      ...(options.map?.key && mapSections(ux).length
        ? [generated("src/generated/map-key.ts", mapKeyModule(options.map.key))]
        : []),
      ...(liveModels(ir, auth).length
        ? [generated("src/routes/events.ts", liveRoute(ir, t, liveModels(ir, auth)))]
        : []),
      generated(
        "src/routes/__root.tsx",
        rootRoute(
          ir,
          t,
          auth,
          ux,
          options.analytics,
          options.content?.consent,
          options.content?.assistant,
          themeOf(ux, options.themes).modes,
          [
            ...(viewEntries(ir, options.content).length ? ["/d"] : []),
            ...(payEntries(ir, options.content).length ? ["/p"] : []),
          ],
          (options.map && mapSections(ux).length && frameHost(options.map)) || undefined,
        ),
      ),
      ...(viewEntries(ir, options.content).length
        ? [
            generated(
              "src/routes/d.$token.tsx",
              viewRoute(ir, t, auth, [
                ...new Set(viewEntries(ir, options.content).map((o) => o.when.model)),
              ]),
            ),
          ]
        : []),
      // A pay link's page (payments.md §4.1), for whoever holds the link.
      ...(payEntries(ir, options.content).length
        ? [generated("src/routes/p.$token.tsx", payLinkRoute())]
        : []),
      generated("src/routes/robots[.]txt.ts", robotsRoute(ir, auth)),
      ...(auth.public.pages.length
        ? [generated("src/routes/sitemap[.]xml.ts", sitemapRoute(ir, auth, t))]
        : []),
      generated("tests/smoke.spec.ts", smokeTests(ir, t, auth)),
      ...(ir.pages.some((p) => p.route === "/")
        ? []
        : [generated("src/routes/index.tsx", indexRoute(ir, ux, auth))]),
    ],
  },
  {
    // Sign-in (smithable.auth.yml): its kit and files only when the app has sign-in.
    key: "auth",
    kit: [
      {
        files: [...SIGN_IN_KIT, "src/kit/person-time.server.ts"],
        used: ({ auth }) => hasSignIn(auth),
      },
    ],
    files: ({ ir, auth, t, ux, options }) => {
      if (!hasSignIn(auth)) return [];
      const onboarding = ir.pages.find((p) => p.pattern.kind === "onboarding");
      const users =
        ir.models.some((m) => userFields(m).length) ||
        ir.actions.some((a) => userFields(a.input).length);
      const people = samplePeople(options.people);
      return [
        generated("src/lib/auth.ts", authModule(auth, ir)),
        // The sample users the development door acts as (docs/design/sample-users.md §5).
        ...(people.length ? [generated("src/generated/people.ts", peopleModule(people))] : []),
        generated("src/generated/roles.ts", rolesModule(auth)),
        // The app card for the administrators (docs/design/app-card.md §4), in src/lib: a model's
        // files are named after it in src/generated, and a model may be called Card.
        generated(
          "src/lib/app-card.server.ts",
          cardModule(ir, auth, options.content, options.cardFiles, options.smithableVersion),
        ),
        generated("src/lib/app-card.ts", cardServerFnModule()),
        generated("src/routes/app-card.tsx", cardRoute()),
        generated(
          "src/routes/sign-in.tsx",
          signInRoute(auth, onboarding?.route, hasInvitations(ir, auth), people.length > 0),
        ),
        ...(users
          ? [
              generated("src/generated/users.ts", usersModule()),
              generated("src/generated/user-choices.server.ts", userChoicesModule()),
            ]
          : []),
        // Invitations and user management, for the users page (see users.ts).
        ...(hasInvitations(ir, auth)
          ? [
              generated(
                "src/generated/users.server.ts",
                usersServerModule(ir, auth, t, people.length > 0),
              ),
              generated("src/generated/users.test.ts", usersTestSource(ir, auth)),
            ]
          : []),
        // Keys for the API, made on the users page (docs/design/integrations.md §2).
        ...(hasKeys(ir, auth)
          ? [
              generated("src/generated/keys.server.ts", keysModule(auth)),
              generated("src/generated/keys.test.ts", keysTestSource(auth)),
              // The API itself: conversions, the OpenAPI description and the routes.
              generated("src/generated/api.server.ts", apiModule(ir, auth, t)),
              ...Object.entries(apiRoutes(ir, auth, t)).map(([path, source]) =>
                generated(path, source),
              ),
              // The same as tools for AI assistants, when the auth file says so (§5b).
              ...(auth.api?.assistants
                ? [
                    generated(
                      "src/generated/mcp.server.ts",
                      mcpModule(ir, auth, t, options.content),
                    ),
                    generated("src/routes/mcp.ts", mcpRoute(ir)),
                  ]
                : []),
            ]
          : []),
        // "Ask": the tools over everything the person may read, and ask().
        ...(auth.assistant
          ? [
              generated(
                "src/generated/ask.server.ts",
                askModule(ir, auth, t, options.content, ux.assistant.voice),
              ),
            ]
          : []),
      ];
    },
  },
  {
    key: "models",
    // The reservation block, for a model with a capacity (docs/design/booking.md), and Markdown
    // fields' editor and formatter: each only in apps that use it.
    kit: [
      {
        // A list's filters and sort control (marketplace.md §2.2), where a page has them,
        files: ["src/kit/Filters.tsx", "src/kit/filter.ts"],
        // and the Saved view's tabs (§2.3); a dashboard's period (reports.md §2.4) and a list mail's
        // dates (`when`) take their range from it too.
        used: ({ ir, auth }) =>
          ir.pages.some(
            (p) =>
              p.filters?.length ||
              p.sortable?.length ||
              (hasSignIn(auth) && p.favorites) ||
              p.period,
          ) || ir.outgoing.some((o) => o.list?.when),
      },
      {
        // Numbers counting up (orders.md §4): the counter a record's number is taken from.
        files: ["src/kit/sequence.server.ts"],
        used: ({ ir }) => ir.models.some((m) => m.fields.some((f) => f.sequence)),
      },
      {
        // Outgoing mail (integrations.md §4.1b): the outbox and its sender.
        files: [
          "src/kit/outgoing.ts",
          "src/kit/outgoing.server.ts",
          "src/kit/call.server.ts",
          // Telling from src/custom code (integrations.md §4.3).
          "src/kit/tell.server.ts",
        ],
        used: ({ ir }) => ir.outgoing.length > 0,
      },
      {
        // A sent document's link (record-documents.md §5) and a pay link (payments.md §4.1).
        files: ["src/kit/view.server.ts"],
        used: ({ ir, options }) => linkEntries(ir, options.content).length > 0,
      },
      {
        // A record's sent documents, beside it.
        files: ["src/kit/SentDocuments.tsx"],
        used: ({ ir, options }) => viewEntries(ir, options.content).length > 0,
      },
      {
        // A pay link's page.
        files: ["src/kit/pay-link.server.ts", "src/kit/PayLink.tsx"],
        used: ({ ir, options }) => payEntries(ir, options.content).length > 0,
      },
      {
        // Live in the app (notifications.md §3): the stream, the banner, the chime.
        files: ["src/kit/live.server.ts", "src/kit/Live.tsx"],
        used: ({ ir, auth }) => liveModels(ir, auth).length > 0,
      },
      {
        // Browser push (notifications.md §4): the sender, its cryptography and the choices.
        files: [
          "src/kit/push.server.ts",
          "src/kit/push-crypto.server.ts",
          "src/kit/PushChoices.tsx",
        ],
        used: ({ ir, auth }) => pushEntries(ir, auth).length > 0,
      },
      {
        // Payments (payments.md): the flow, the return page, the fake provider's page.
        files: [
          "src/kit/payments.server.ts",
          "src/kit/payments-providers.server.ts",
          "src/kit/PaymentBack.tsx",
          "src/kit/FakeCheckout.tsx",
          "src/kit/RecordPayments.tsx",
          "src/kit/PaymentsPage.tsx",
        ],
        used: ({ ir }) => ir.payments.length > 0,
      },
      {
        // Texts (notifications.md §5): the sender, the person's number and choices.
        files: ["src/kit/sms.server.ts", "src/kit/SmsChoices.tsx"],
        used: ({ ir, auth }) => smsEntries(ir, auth).length > 0,
      },
      {
        // A hero's film (section-film.md): only an app with one gets the code that plays it.
        files: ["src/kit/Film.tsx"],
        used: ({ options }) =>
          Object.values(options.content?.pages ?? {}).some((page) =>
            Object.values(page.sections ?? {}).some((section) => section.image?.film),
          ),
      },
      {
        // A contact section's provider map (contact-map.md §2.1): only where a look asks for one.
        files: ["src/kit/ContactFrame.tsx"],
        used: ({ ux, options }) => Boolean(options.map) && mapSections(ux).length > 0,
      },
      {
        // A contact section's own map (contact-map.md §4): only where a section has a usable cut
        // and no frame is named. Only these files import Leaflet, so no other app builds it in.
        files: ["src/kit/ContactMap.tsx", "src/kit/ContactMapDraw.tsx", "public/maps/NOTICES.txt"],
        used: ({ ux, options }) => localCuts(ux, options).length > 0,
      },
      {
        // "Contact the owner" on a record's page (marketplace.md §2.4).
        files: ["src/kit/ContactOwner.tsx"],
        used: ({ ir, auth }) => hasSignIn(auth) && ir.pages.some((p) => p.contact),
      },
      {
        // An app in several languages (docs/design/languages.md §3): where a page's comes from.
        files: ["src/kit/language.ts", "src/kit/language.server.ts", "src/kit/Languages.tsx"],
        used: ({ options }) => Boolean(options.content?.languages?.length),
      },
      {
        // A list on a record page shown as a conversation (docs/design/conversation.md).
        files: ["src/kit/Thread.tsx"],
        used: ({ ux }) =>
          Object.values(ux.pages).some((p) => Object.values(p.lists ?? {}).includes("thread")),
      },
      {
        // One person's time (appointments.md §4): the free-time arithmetic and the form's picker.
        files: ["src/kit/slots.ts", "src/kit/Slots.tsx"],
        used: ({ ir }) => ir.models.some((m) => m.occupies),
      },
      {
        files: ["src/kit/Reserve.tsx"],
        used: ({ ir, auth }) => hasSignIn(auth) && ir.models.some((m) => m.capacity),
      },
      {
        files: ["src/kit/ActionButton.tsx"],
        used: ({ ir, auth }) =>
          ir.pages.some((p) => standardActions(p, ir).length) ||
          selects(ir, auth) ||
          ir.models.some((m) => m.trash),
      },
      {
        // Chosen rows on a crud list (actions.md §9).
        files: ["src/kit/SelectionBar.tsx"],
        used: ({ ir, auth }) => selects(ir, auth) || ir.models.some((m) => m.trash),
      },
      {
        // Merging two records (docs/design/intents.md §3): the button and its form.
        files: ["src/kit/MergeDialog.tsx"],
        used: ({ ir }) => ir.actions.some((a) => !a.custom && a.merge),
      },
      {
        // Splitting a record (docs/design/intents.md §4): the button, its form and its undo.
        files: ["src/kit/SplitDialog.tsx"],
        used: ({ ir }) => ir.actions.some((a) => !a.custom && a.split),
      },
      {
        // The trash (docs/design/trash.md): its page, the notice's Undo, a trashed record's banner.
        files: ["src/kit/Trash.tsx"],
        used: ({ ir }) => ir.models.some((m) => m.trash),
      },
      {
        // A record as a document (docs/design/record-documents.md §4.2): its printed page.
        files: ["src/kit/Document.tsx"],
        used: ({ ir }) => ir.pages.some((p) => p.document),
      },
      {
        // Keys for the API, on the users page (docs/design/integrations.md §2).
        files: ["src/kit/Keys.tsx", "src/kit/api.server.ts"],
        used: ({ ir, auth }) => hasKeys(ir, auth),
      },
      {
        // Finding, counting and adding up in the data modules: for the API and for "Ask". The
        // refusals (refusal.ts) come with every app: the log and a record's rules use them too.
        files: ["src/kit/where.ts"],
        used: ({ ir, auth }) => hasKeys(ir, auth) || Boolean(auth.assistant),
      },
      {
        // The administrator's inspector on the data page (docs/design/assistant.md §4): the
        // wording rules (§5), the answering loop and the panel.
        files: [
          "src/kit/ask.ts",
          "src/kit/asked.ts",
          "src/kit/assistant.server.ts",
          "src/kit/grounded.ts",
          "src/kit/Inspector.tsx",
          "src/kit/SoundControls.tsx",
          "src/kit/speech.ts",
          "src/kit/speech.test.ts",
        ],
        used: ({ ir, auth }) =>
          Boolean(auth.assistant) ||
          (hasInspector({ ir, auth }) && ir.pages.some((p) => p.pattern.kind === "data")),
      },
      {
        // The API as tools for AI assistants (docs/design/integrations.md §5b).
        files: ["src/kit/mcp.server.ts"],
        used: ({ ir, auth }) => hasKeys(ir, auth) && Boolean(auth.api?.assistants),
      },
      {
        // "Ask" for the people who use the app (docs/design/assistant.md §6).
        files: ["src/kit/Ask.tsx"],
        used: ({ auth }) => Boolean(auth.assistant),
      },
      {
        // The tools as /mcp and the app's own panels offer and check them.
        files: ["src/kit/tools.ts"],
        used: ({ ir, auth }) =>
          (hasKeys(ir, auth) && Boolean(auth.api?.assistants)) || Boolean(auth.assistant),
      },
      {
        files: ["src/kit/Markdown.tsx", "src/kit/MarkdownFormatted.tsx"],
        used: ({ ir }) => hasMarkdown(ir),
      },
      {
        files: [
          "src/kit/uploads.ts",
          "src/kit/receipts.server.ts",
          "src/kit/PictureInput.tsx",
          "src/kit/FileInput.tsx",
          "src/routes/files/$model.$field.ts",
          "src/routes/files/$model.$id.$field.ts",
          "src/routes/files/$model.$id.$field.$n.ts",
        ],
        used: ({ ir }) => hasUploads(ir),
      },
    ],
    files: ({ ir, t, auth, ux, options }) => [
      generated("src/db/schema.ts", schemaModule(ir, auth, ux, options.content)),
      generated("src/db/seed.ts", seedModule(ir, options)),
      ...(hasUploads(ir) ? [generated("src/generated/uploads.ts", uploadsModule(ir, t))] : []),
      // Files reviewed before others see them (docs/design/file-review.md).
      ...(reviewed(ir).length && options.auth
        ? [
            generated("src/generated/review.server.ts", reviewServerModule(ir, t, options.auth)),
            generated("src/generated/review.ts", reviewRolesModule(ir, options.auth)),
          ]
        : []),
      // The daily emptying of the trash, in the order the models point to each other.
      ...(ir.models.some((m) => m.trash)
        ? [generated("src/generated/trash.server.ts", trashModule(ir, t))]
        : []),
      ...(ir.models.length
        ? [
            generated(
              "src/generated/access.test.ts",
              accessTestSource(
                ir,
                auth,
                viewEntries(ir, options.content).map((o) => o.when.model),
              ),
            ),
            // The hook points: after a record changes, and daily (see hooks.ts).
            generated("src/generated/hooks.ts", hooksModule(ir, t, options.plugins)),
            custom("src/custom/hooks.ts", hooksStub()),
          ]
        : []),
      ...ir.models.flatMap((model) => {
        const base = `src/generated/${kebab(model.name)}`;
        const importing = importModels(
          ir,
          hasKeys(ir, auth) ? apiParts(ir, auth, t).models.map((m) => m.model.name) : [],
        ).includes(model);
        const test = hasFormulas(model) ? formulasTestSource(model) : undefined;
        return [
          generated(`${base}.ts`, modelModule(model, t, ir, auth, ux)),
          generated(`${base}.schema.ts`, modelSchemaModule(model, t, auth)),
          // A name made of parts (docs/design/record-names.md): its function, for server and page.
          ...(named(ir, ux, model)
            ? [generated(`${base}.name.ts`, nameModule(ir, model, t, ux))]
            : []),
          generated(
            `${base}.server.ts`,
            dataModule(model, t, ir, auth, ux, linkedModels(ir, options.content)),
          ),
          // A record as its document, read by its page and by a mail that sends it (record-documents.md §5).
          ...ir.pages
            .filter(
              (p) => p.pattern.kind === "crud" && p.pattern.model === model.name && p.document,
            )
            .slice(0, 1)
            .map((p) =>
              generated(
                `${base}.document.server.ts`,
                documentReader(p, model, ir, t, auth) as string,
              ),
            ),
          // Import from a file, and a JSON list in the API (A 238).
          ...(importing
            ? [
                generated(`${base}.import.server.ts`, importModule(ir, model, t)),
                generated(`${base}.import.ts`, importFunctions(model)),
              ]
            : []),
          ...(hasFormulas(model)
            ? [generated(`${base}.formulas.ts`, formulasModuleSource(model, ir))]
            : []),
          ...(test ? [generated(`${base}.formulas.test.ts`, test)] : []),
        ];
      }),
    ],
  },
  {
    key: "actions",
    files: ({ ir, t, auth, options }) => {
      // The models whose records may hold links: a merge or split that trashes one ends them.
      const sending = linkedModels(ir, options.content);
      // A standard action is generated whole; a custom one gets a stub to implement, once.
      return ir.actions.flatMap((action) =>
        action.custom
          ? [
              generated(
                `src/generated/actions/${kebab(action.name)}.ts`,
                actionModule(action, ir, auth, t),
              ),
              generated(
                `src/generated/actions/${kebab(action.name)}.input.ts`,
                actionInputModule(action),
              ),
              generated(
                `src/generated/actions/${kebab(action.name)}.server.ts`,
                customActionServer(action, ir, t),
              ),
              custom(`src/custom/actions/${kebab(action.name)}.ts`, actionStub(action)),
              // Its examples, as the test the app runs its code by (intents.md §6).
              ...(action.examples?.length
                ? [
                    generated(
                      `src/generated/actions/${kebab(action.name)}.test.ts`,
                      examplesTest(action, ir, auth) as string,
                    ),
                  ]
                : []),
            ]
          : action.split
            ? [
                generated(
                  `src/generated/actions/${kebab(action.name)}.ts`,
                  splitActionModule(action, ir, auth, t),
                ),
                generated(
                  `src/generated/actions/${kebab(action.name)}.server.ts`,
                  splitActionServer(action, ir, auth, t, sending),
                ),
              ]
            : action.merge
              ? [
                  generated(
                    `src/generated/actions/${kebab(action.name)}.ts`,
                    mergeActionModule(action, ir, auth, t),
                  ),
                  generated(
                    `src/generated/actions/${kebab(action.name)}.server.ts`,
                    mergeActionServer(action, ir, auth, t, sending),
                  ),
                ]
              : [
                  generated(
                    `src/generated/actions/${kebab(action.name)}.ts`,
                    standardActionModule(action, ir, auth, t),
                  ),
                  generated(
                    `src/generated/actions/${kebab(action.name)}.server.ts`,
                    standardActionServer(action, ir, auth, t),
                  ),
                ],
      );
    },
  },
  {
    key: "incoming",
    // An address other services call; a custom one gets a stub to implement, once.
    files: ({ ir, t }) =>
      ir.incoming.flatMap((incoming) => [
        generated(`src/routes/incoming/${incoming.name}.ts`, incomingRoute(incoming, ir, t)),
        ...(incoming.custom
          ? [custom(`src/custom/incoming/${kebab(incoming.name)}.ts`, incomingStub(incoming))]
          : []),
      ]),
  },
  {
    key: "door",
    // The development door the host makes sample users act through (docs/design/sample-users.md §4).
    files: ({ ir, t, auth, options }) => [
      generated(
        "src/generated/dev-door.server.ts",
        doorModule(ir, auth, t, hasSignIn(auth) ? samplePeople(options.people) : []),
      ),
      ...Object.entries(
        doorRoutes(ir, auth, hasSignIn(auth) ? samplePeople(options.people) : []),
      ).map(([path, source]) => generated(path, source)),
    ],
  },
  {
    key: "timers",
    // What the app does on a clock (docs/design/timed-actions.md): the minute's tick.
    kit: [{ files: ["src/kit/clock.ts"], used: ({ ir }) => ir.timers.length > 0 }],
    files: ({ ir, t }) =>
      ir.timers.length ? [generated("src/generated/timers.server.ts", timersModule(ir, t))] : [],
  },
  {
    key: "queries",
    files: ({ ir, t }) =>
      ir.queries.flatMap((query) => [
        generated(`src/generated/queries/${kebab(query.name)}.ts`, queryContract(query, ir, t)),
        custom(`src/custom/queries/${kebab(query.name)}.ts`, queryStub(query, ir, t)),
      ]),
  },
  {
    key: "pages",
    // A page pattern's kit files, only when a page uses the pattern.
    kit: Object.entries(PAGE_GENERATORS).flatMap(([kind, g]) =>
      g.kit
        ? [
            {
              files: g.kit,
              used: ({ ir, auth, ux }) =>
                // The site's frame (LandingLayout) is the landing kit's: a public blog or
                // catalog uses it without a landing page.
                (kind === "landing" && hasSite(ir, auth, ux)) ||
                // Parts beside a kind's own page are the landing's sections.
                (kind === "landing" && ir.pages.some((p) => partSections(p).length > 0)) ||
                // The owner's notice on a record (ReviewNotice) is the review kit's too.
                (kind === "review" && hasSignIn(auth) && ir.models.some((m) => m.review)) ||
                ir.pages.some(
                  (p) =>
                    p.pattern.kind === kind ||
                    // A section of any page may be a calculator too.
                    (kind === "calculator" && p.sections.some((s) => s.calculator)),
                ),
            },
          ]
        : [],
    ),
    files: (ctx) =>
      ctx.ir.pages.flatMap((page) => {
        const dir = page.route === "/" ? "src/routes" : `src/routes${page.route}`;
        // A page's actions each get a route; the rest depends on its pattern.
        const actions = (page.actions ?? []).flatMap((name) => {
          const action = ctx.ir.actions.find((a) => a.name === name && a.custom);
          return action
            ? [
                generated(
                  `${dir}/actions/${kebab(name)}.tsx`,
                  actionRoute(page, action, ctx.ir, ctx.t),
                ),
              ]
            : [];
        });
        const routes = Object.entries(pageRoutes(page, ctx)).map(([file, content]) =>
          generated(`${dir}/${file}`, content),
        );
        // A calculator, a page or a section of one: its fields and formulas as modules.
        const calculators = [
          ...(page.pattern.kind === "calculator"
            ? [[page.id, page.pattern.calculator, undefined] as const]
            : []),
          ...page.sections.flatMap((s) =>
            s.calculator ? [[`${page.id}.${s.name}`, s.calculator, s.name] as const] : [],
          ),
        ];
        const modules = calculators.flatMap(([name, calculator, section]) =>
          Object.entries(
            calculatorFiles(name, calculator, page.id, ctx.ir, ctx.t, ctx.ux, section),
          ).map(([path, content]) => generated(path, content)),
        );
        // A page or section of your own: its component, created once (calculator.md §4).
        const own = [
          ...(page.pattern.kind === "custom"
            ? [
                custom(
                  `src/custom/pages/${page.pattern.component}.tsx`,
                  customPageStub(page.pattern.component),
                ),
              ]
            : []),
          // A component two sections share is created once, by the first of them.
          ...page.sections.flatMap((s) =>
            s.component &&
            ctx.ir.pages.flatMap((p) => p.sections).find((x) => x.component === s.component) === s
              ? [custom(`src/custom/sections/${s.component}.tsx`, customSectionStub(s.component))]
              : [],
          ),
        ];
        return [...actions, ...routes, ...modules, ...own];
      }),
  },
  {
    // A plugin's own files, only in its folder: everything else is built from its expansion.
    key: "plugins",
    files: ({ ir, options }) =>
      (options.plugins ?? []).flatMap((plugin) => {
        const value = ir.extensions?.[plugin.key];
        if (value === undefined || !plugin.generate) return [];
        const folder = `src/generated/plugins/${plugin.key}/`;
        return plugin.generate(value, ir).map((file) => {
          if (!file.path.startsWith(folder) || file.path.includes(".."))
            throw new Error(
              `The ${plugin.key} plugin may only write files in ${folder}, not ${file.path}.`,
            );
          return generated(file.path, file.content);
        });
      }),
  },
];

/** Whether the app has a public site: a landing page, a public blog, or a public catalog at "/". */
function hasSite(ir: SpecIR, auth: AuthIR, ux: UxIR): boolean {
  return ir.pages.some(
    (p) =>
      p.pattern.kind === "landing" ||
      ux.pages[p.id]?.frame === "site" ||
      publicArticles(p, { auth }) ||
      (p.route === "/" && p.pattern.kind === "crud" && auth.public.pages.includes(p.id)),
  );
}

/** Whether a crud list offers chosen rows: an action that changes records, or delete with sign-in. */
function selects(ir: SpecIR, auth: AuthIR): boolean {
  return ir.pages.some(
    (p) =>
      p.pattern.kind === "crud" && (hasSignIn(auth) || standardActions(p, ir).some((a) => !a.copy)),
  );
}

/** The map provider's key, read on the server from the setting the context names; never in the files. */
function mapKeyModule(name: string): string {
  // Only a MAP_ setting reaches the visitor; another name is refused, never written as code.
  if (!new RegExp(MAP_KEY).test(name))
    throw new Error(`The map's key "${name}" is not a MAP_ setting.`);
  return `${HEADER}import { createServerFn } from "@tanstack/react-start";

/** The provider's key for the contact map, or "" when the server has none (the map then says so). */
export const mapKey = createServerFn().handler(async () => process.env.${name} ?? "");
`;
}
