import {
  type AuthIR,
  closedLists,
  emptyContent,
  emptyUx,
  isFiles,
  isPictures,
  isSound,
  isUpload,
  kebab,
  type SpecIR,
  storesFiles,
  storesPictures,
  translationMap,
  withBusiness,
} from "@smithable/core";
import { accessTestSource } from "./access-test.js";
import { paidModule } from "./data/paid.js";
import { outgoingRetentionTest } from "./outgoing-retention.test.source.js";
import "./actions.js";
import { apiModule, apiParts, apiRoutes, askModule, mcpModule, mcpRoute } from "./api.js";
import {
  authModule,
  hasInvitations,
  hasSignIn,
  SIGN_IN_KIT,
  signInRoute,
  userChoicesModule,
} from "./auth.js";
import "./calculators.js";
import { cardModule, cardRoute, cardServerFnModule } from "./card.js";
import { closedModule } from "./data/closed.js";
import { neededModels, neededModule } from "./data/needed.js";
import { dataModule, isMarkdown, modelModule, modelSchemaModule, trashModule } from "./data.js";
import { doorModule, doorRoutes, peopleModule, samplePeople } from "./dev-door.js";
import "./examples.js";
import { formulasModuleSource, formulasTestSource, hasFormulas } from "./formulas.js";
import { hooksModule, hooksStub } from "./hooks.js";
import "./icons.js";
import { importFunctions, importModels, importModule } from "./import-module.js";
import "./incoming.js";
import { hasKeys, keysModule, keysTestSource } from "./keys.js";
import "./merge.js";
import { named, nameModule } from "./names.js";
import { closesModule, closing } from "./occupies.js";
import {
  hasOutbox,
  linkEntries,
  linkedModels,
  liveModels,
  payEntries,
  pushEntries,
  saidWorked,
  smsEntries,
  viewEntries,
} from "./outgoing.js";
import "./pages/articles.js";
import { asksAnything } from "./pages/asked.js";
import "./pages/calendar.js";
import "./pages/custom.js";
import { hasInspector } from "./pages/data.js";
import { documentReader } from "./pages/document.js";
import "./pages/index.js";
import { placesPictures } from "./pages/landing.js";
import "./pages/legal.js";
import { askingPages, leadingPages, TAKEN } from "./pages/root.js";
import "./payments.js";
import { namesModule, namesTestSource } from "./people-names.js";
import "./push.js";
import { reviewed, reviewRolesModule, reviewServerModule } from "./review.js";
import { schemaModule, seedModule, tableClash } from "./schema.js";
import {
  dataKey,
  dropUnusedImports,
  type GenContext,
  type GeneratedFile,
  type GenerateOptions,
  HEADER,
  mergeActions,
  names,
  type SectionGenerator,
  standardActions,
  type Texts,
  texts,
  userFields,
} from "./shared.js";
import "./smoke.js";
import "./split.js";
import "./stack.js";
import "./stack-pins.js";
import "./looks.js";
import { SURFACE } from "./surface.js";
import { TEMPLATES } from "./templates.gen.js";
import "./themes.js";
import "./timers.js";
import { recordsModule, useFile } from "./use.js";
import { rolesModule, usersServerModule, usersTestSource } from "./users.js";

export { favicon } from "./generate/app-files.js";
export { privacyReviews } from "./generate/privacy.js";
export { readme } from "./generate/readme.js";
export { starterSources } from "./generate/starters.js";

// The parts load after the modules above, which load in the order they always have: the adapter's
// modules import one another, and a part loaded first would reach them in another order.
import "./generate/app-files.js";
import { answerFiles } from "./generate/answers.js";
import { edit } from "./generate/edit.js";
import {
  importedPath,
  importsTx,
  localImports,
  pagesImported,
  wordsIfUsed,
} from "./generate/imports.js";
import {
  CELL_WORDS_FILE,
  FORMATS_FILE,
  formatsFile,
  WORDS_DIR,
  WORDS_FILE,
  wordsFiles,
} from "./generate/kit.js";
import "./generate/readme.js";
import "./generate/starters.js";
import { custom, generated } from "./generate/file.js";
import { actions } from "./generate/sections/actions.js";
import { app } from "./generate/sections/app.js";
import { incoming } from "./generate/sections/incoming.js";
import { pages } from "./generate/sections/pages.js";
import { plugins } from "./generate/sections/plugins.js";
import { queries } from "./generate/sections/queries.js";
import { timers } from "./generate/sections/timers.js";

/** What the shared kit has only for a records section's own picture (kit/LandingPicture.tsx). */
const SECTION_PICTURE =
  /^ *\{?\/\* section-picture \*\/\}?\n[\s\S]*?\/\* end-section-picture \*\/\}?\n/gm;
const SECTION_PICTURE_FILES = [
  "src/kit/LandingRecordCards.tsx",
  "src/kit/LandingSection.tsx",
  "src/styles.css",
];

const SCAFFOLD = new Set([
  "pnpm-workspace.yaml",
  ".gitignore",
  ".dockerignore",
  "CLAUDE.md",
  ".mcp.json",
]);

/**
 * The kit's outbox (src/kit/outgoing.server.ts) as an app has it where no mail says where a reply
 * goes. The website build knows a kit file by its text, so it asks this too.
 */
export function withoutReplyTo(content: string): string {
  return content.replace(/^ *\/\* reply-to \*\/[\s\S]*?\/\* end-reply-to \*\/\n/gm, "");
}

/** An app without sign-in has no page to send a visitor to: its guard refuses them instead (T3780). */
function withoutSignIn(files: GeneratedFile[]): void {
  const file = files.find((f) => f.path === "src/kit/page-guard.ts");
  if (!file) return;
  for (const [from, to] of [
    [
      "A visitor is sent to sign\n// in; a signed-in person whose role may not open the page gets the refusal, answered 403 where the\n// page is rendered on the server (A 214).",
      "This app has\n// no sign-in: who may not open the page gets the refusal, answered 403 where the page is rendered\n// on the server (A 214).",
    ],
    ['import { redirect } from "@tanstack/react-router";\n', ""],
    [
      "sends visitors to sign in, and refuses users without the role.",
      "refuses a page that is not public.",
    ],
    ["  href: string,\n", "  _href: string,\n"],
    [
      "  if (closed && !viewer) {\n    refusedStatus(401);\n    throw new AccessDenied(false);\n  }\n  if (allows(rule, viewer)) return;",
      "  if (!closed && allows(rule, viewer)) return;",
    ],
    [
      "  if (!viewer) throw redirect({ href: `/sign-in?redirect=${encodeURIComponent(href)}` });\n",
      "",
    ],
  ] as const) {
    if (!file.content.includes(from)) throw new Error(`The page guard has changed: ${from}`);
    file.content = file.content.split(from).join(to);
  }
}

/** Generates a complete TanStack Start app from the IR. Pure and deterministic. */
export function generateApp(spec: SpecIR, given: GenerateOptions): GeneratedFile[] {
  // The firm's details stand in every section that says none, before anything reads the texts.
  const options = given.content
    ? { ...given, content: withBusiness(given.content, spec).content }
    : given;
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
    pageOf: new Map(),
    t: texts(options.content ?? emptyContent()),
    auth: options.auth,
    ux: options.ux ?? emptyUx(),
    options,
  };
  const kits = SECTION_GENERATORS.flatMap((g) => g.kit ?? []);
  const selectedKit = new Set(kits.filter((k) => k.used?.(ctx)).flatMap((k) => k.files));
  const listedKit = new Set(kits.flatMap((k) => k.files));
  const importedKit = new Set(
    kits.filter((k) => !k.used).flatMap((k) => k.files.filter((path) => !selectedKit.has(path))),
  );
  // Of the word files, copy the app's languages. Cell words are shared by all apps.
  const files: GeneratedFile[] = Object.entries(TEMPLATES)
    .filter(
      ([path]) => path === CELL_WORDS_FILE || (!path.startsWith(WORDS_DIR) && path !== WORDS_FILE),
    )
    // Keep import-selected parts available until the emitted imports are final.
    .filter(([path]) => !listedKit.has(path) || selectedKit.has(path) || importedKit.has(path))
    .map(([path, content]) => ({
      path,
      content: path === FORMATS_FILE ? formatsFile(ir, ctx.options.content?.language) : content,
      zone: SCAFFOLD.has(path) ? "scaffold" : "kit",
    }));
  if (ctx.auth && !hasSignIn(ctx.auth)) withoutSignIn(files);
  // Likewise the outbox's, for apps where no mail says where a reply goes.
  if (!ctx.ir.outgoing.some((o) => o.replyTo))
    for (const file of files)
      if (file.path === "src/kit/outgoing.server.ts") file.content = withoutReplyTo(file.content);
  // Keep the shared kit byte-identical for apps without an inverse band.
  if (
    !Object.values(ctx.ux.pages).some((page) =>
      Object.values(page.looks ?? {}).some((look) => look.band === "inverse"),
    )
  ) {
    for (const file of files) {
      if (file.path === "src/kit/LandingLayout.tsx" || file.path === "src/styles.css") {
        file.content = edit(
          file.path,
          file.content,
          /^ *\/\* inverse-header \*\/[\s\S]*?\/\* end-inverse-header \*\/\n/m,
          "",
        );
      }
    }
  }
  // Likewise for apps where no section has a picture beside its records or behind them.
  if (!placesPictures(ctx))
    for (const file of files)
      if (SECTION_PICTURE_FILES.includes(file.path))
        file.content = file.content.replace(SECTION_PICTURE, "");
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
  askingPages(files, ir);
  leadingPages(files, ir, ctx.ux, ctx.auth);
  for (const file of files)
    if (file.zone === "generated") file.content = pagesImported(file.content);
  // A generated server module imports what its owner's kind may need (support-portal-path.md §2)
  // and keeps what its body names, so the app's type-check stays clean.
  for (const file of files)
    if (file.zone === "generated" && /\.tsx?$/.test(file.path))
      file.content = dropUnusedImports(file.content);
  const start = underStart(files);
  // No article of a blog at "/" has an address of the app's own, nor another language's.
  const taken = [
    ...(start.own ?? []).filter((at) => !at.endsWith("/")),
    ...(content?.languages ?? []).map((code) => `/${code}`),
  ];
  for (const file of files)
    if (file.zone === "generated")
      file.content = file.content.replace(TAKEN, () =>
        TAKEN.replace(" = [];", ` = ${JSON.stringify(taken)};`),
      );
  if (content?.languages?.length) translatedApp(files, ctx, start);
  files.push(clocksModule(files));
  if (files.some((f) => f.path === "src/lib/auth.ts")) personTime(files);
  if (files.some((f) => f.path === "src/lib/auth.ts") && ir.models.some((m) => m.window))
    seesAll(files);
  files.push(...answerFiles(files, ctx));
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
  // The same for two tables: the module would not build, whoever's they are.
  const schema = files.find((f) => f.path === "src/db/schema.ts");
  const clash = schema && tableClash(schema.content, ir.models);
  if (clash) throw new Error(clash);
  // A page or section that is asked may have the kit's search box, which its own code draws.
  const own = [
    ...(options.customKitModules ?? []),
    ...(asksAnything(ir) ? ["#/kit/SearchBox"] : []),
  ];
  return keepImportedKit(files, importedKit, own).sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
}

/** Follow imports from emitted files into kit parts whose use spans several features. */
function keepImportedKit(
  files: GeneratedFile[],
  importedKit: ReadonlySet<string>,
  customKitModules: readonly string[],
): GeneratedFile[] {
  const candidates = new Map(
    files
      .filter(({ path }) => importedKit.has(path))
      .map((file) => [file.path.replace(/\.tsx?$/, ""), file]),
  );
  const needed = new Set<string>();
  const queue = files.filter(({ path }) => !importedKit.has(path));
  const keep = (module: string) => {
    const file = candidates.get(module.replace(/\.[jt]sx?$/, ""));
    if (!file || needed.has(file.path)) return;
    needed.add(file.path);
    queue.push(file);
  };
  for (const { module, when } of SURFACE)
    if (!when && module.startsWith("#/kit/")) keep(`src/${module.slice(2)}`);
  for (const module of customKitModules) keep(`src/${module.slice(2)}`);
  for (const { path, content } of queue) {
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
    for (const module of localImports(content)) {
      keep(importedPath(path, module));
    }
  }
  return files.filter(({ path }) => !importedKit.has(path) || needed.has(path));
}

/**
 * A person's own time zone and clock (A 220): the save, checked against the runtime's zones and
 * the two clocks, and each page rendered as the person's browser will show it.
 */
/**
 * A person's choice to see what is not on show (docs/design/show-window.md §5): read and kept
 * for the signed-in person alone, on their own row; never a visitor's or a key's.
 */
function seesAll(files: { path: string; content: string; zone: string }[]): void {
  files.push({
    path: "src/generated/sees-all.ts",
    content: `${HEADER}import { createServerFn } from "@tanstack/react-start";
import { eq } from "drizzle-orm";
import { db } from "#/db";
import { user } from "#/db/schema";
import { AccessDenied } from "#/kit/access";
import { currentViewer } from "#/lib/viewer.server";

/** Whether the signed-in person chose to see what is not on show. */
export const mySeesAll = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  if (!viewer || viewer.id.startsWith("key:")) return false;
  return db.select({ on: user.seesAll }).from(user).where(eq(user.id, viewer.id)).get()?.on ?? false;
});

/** Keeps that choice, the person's own only. */
export const saveMySeesAll = createServerFn({ method: "POST" })
  .validator((on: unknown): boolean => {
    if (typeof on !== "boolean") throw new Error("On or off.");
    return on;
  })
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    if (!viewer || viewer.id.startsWith("key:")) throw new AccessDenied(viewer !== null);
    db.update(user).set({ seesAll: data }).where(eq(user.id, viewer.id)).run();
  });
`,
    zone: "generated",
  });
}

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
  const signsIn = start.content.includes('from "#/lib/auth"');
  for (const [from, to] of [
    ["/**\n * Server functions are what", middleware],
    ["requestMiddleware: [trace,", "requestMiddleware: [trace, personTime,"],
    [
      'import { traced } from "#/kit/trace.server";',
      `import { inPersonTime } from "#/kit/person-time.server";
${signsIn ? "" : 'import { auth } from "#/lib/auth";\n'}import { traced } from "#/kit/trace.server";`,
    ],
  ] as const)
    start.content = edit(start.path, start.content, from, to);
}

/** The modules that start a clock of their own when they are loaded. */
const CLOCKS = [
  "src/generated/hooks.ts",
  "src/generated/timers.server.ts",
  "src/kit/audit.server.ts",
  "src/kit/outgoing.server.ts",
  "src/kit/payments.server.ts",
  "src/kit/receipts.server.ts",
];

/**
 * Every clock the app has, in one module: /health loads it and the server asks for /health when it
 * starts, so timers run and what was queued before a restart goes out without a visitor.
 */
function clocksModule(files: GeneratedFile[]): GeneratedFile {
  const own = CLOCKS.filter((path) => files.some((f) => f.path === path));
  return generated(
    "src/generated/clocks.server.ts",
    `${HEADER}// Each of these starts its own clock when it is loaded; src/routes/health.ts loads them all.
${own.map((path) => `import "#/${path.slice("src/".length).replace(/\.ts$/, "")}";\n`).join("")}`,
  );
}

/**
 * What stands right under "/" in the app's routes: whether there is a New page, and, where an
 * article's or a record's address is open there ("/$address"), every address the app has itself.
 */
function underStart(files: GeneratedFile[]): { form: boolean; own?: string[] } {
  const own = new Set(["/_serverFn/"]);
  let form = false;
  let open = false;
  for (const { path } of files) {
    const route = /^src\/routes\/(.+)\.tsx?$/.exec(path)?.[1];
    if (!route || route.startsWith("__")) continue;
    // A dot parts an address as a slash does, but in brackets, which keep what they hold as written: robots[.]txt, [_dev], p.$token.
    const [first = "", ...rest] = route
      .split(/\/|(?<!\[)\.(?!\])/)
      .map((part) => part.replace(/\[(.+?)\]/g, "$1"));
    const page = rest.length === 0 || (rest.length === 1 && rest[0] === "index");
    if (first === "index") continue;
    if (first.startsWith("$")) open = true;
    else own.add(page ? `/${first}` : `/${first}/`);
    if (first === "new" && page) form = true;
  }
  // A folder's own page says the folder too.
  const said = [...own].filter((at) => !at.endsWith("/") || !own.has(at.slice(0, -1)));
  return { form, ...(open && { own: said.sort() }) };
}

/**
 * An app in several languages (languages.md §3): which they are and the public pages' addresses
 * (src/generated/languages.ts); the router reading a public page's language from the address's
 * prefix and writing it into the links; each request on the server answered in its page's.
 */
function translatedApp(
  files: GeneratedFile[],
  { ir, auth, options }: GenContext,
  under: ReturnType<typeof underStart>,
): void {
  // A generated file that reads a text in the page's language imports tx.
  for (const file of files)
    if (file.zone === "generated" && /\btx\(/.test(file.content) && !importsTx(file.content))
      file.content = file.content.replace(
        /^import /m,
        'import { tx } from "#/kit/words";\nimport ',
      );
  const content = options.content as NonNullable<GenerateOptions["content"]>;
  const publicRoutes = ir.pages.filter((p) => auth.public.pages.includes(p.id)).map((p) => p.route);
  const start = publicRoutes.includes("/") ? under : undefined;
  if (start?.form && !ir.pages.some((p) => p.route === "/new")) publicRoutes.push("/new");
  files.push({
    path: "src/generated/languages.ts",
    content: `${HEADER}import type { Offered } from "#/kit/language";

/** The app's languages, and the pages whose address names one (/sv/…). */
export const OFFERED: Offered = ${JSON.stringify({ main: content.language, others: content.languages, public: [...new Set(publicRoutes)].sort(), own: start?.own })};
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
  // A mail to a user is in their language; one to an address that is no one's in the page's. The
  // lines stand in outgoing's loop, or with payments in tellOne, which returns where the loop goes on.
  swap("src/generated/outgoing.server.ts", [
    [
      "id: schema.user.id, email: schema.user.email })",
      "id: schema.user.id, email: schema.user.email, language: schema.user.language })",
    ],
    [
      / {4}const shown = SHOWN\[model\]\?\.\(tx, record\);\n {4}if \(!shown \|\| !entry\.to\) (continue|return);\n/,
      `    if (!entry.to) $1;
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
      /( {4}for \(const \[spoken, to\] of groups\)\n[\s\S]*?) {4}\/\/ Whom it goes to, first: .*\n {4}const to = .*\n {4}if \(!to\.length && (.*\n) {4}if \(!to\.length\) (?:continue|return);\n/,
      "    if (!groups.size && $2$1",
    ],
    [
      / {4}\/\/ Whom it goes to, first: .*\n {4}const to = entry\.to\(tx, record\);\n {4}if \(!to\.length\) (?:continue|return);\n/,
      "",
    ],
    [
      /(\n {4}(?:if \(entry\.mail !== false\) )?queueMail\(tx, viewer, happening, (?:to|told), entry\.when === "created"\);(?:\n {4}\})?)/,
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
          `    ${JSON.stringify(f.name)}: { kind: "${storesFiles(f) ? "file" : "picture"}"${isSound(f) ? ", sound: true" : ""}, data: ${n.data}, access: ${n.access}, key: ${JSON.stringify(dataKey(f))}${model.window ? ", windowed: true" : ""} },`,
      );
    return `  ${JSON.stringify(kebab(model.name))}: {\n${fields.join("\n")}\n  },`;
  });
  return `${HEADER}// The records' pictures and documents: which data function and access each one goes through (src/routes/files/).
import type { ModelAccess, Viewer } from "#/kit/access";
${models.map((m) => `import { ${names(m, t).access}, ${names(m, t).data} } from "./${kebab(m.name)}.server";`).join("\n")}

export interface UploadField {
  kind: "picture" | "file";
  /** It takes sounds, and no documents. */
  sound?: true;
  data: { get(viewer: Viewer | null, id: number): Promise<unknown>; uses(file: string): boolean };
  access: ModelAccess;
  /** The field's key in a record. */
  key: string;
  /** Its record may be on show only between two times (show-window.md §4): never kept by a cache. */
  windowed?: boolean;
}

export const UPLOADS: Record<string, Record<string, UploadField>> = {
${entries.join("\n")}
};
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

/** Each part of the spec's files, in the order of the spec's sections. */
const SECTION_GENERATORS: SectionGenerator[] = [
  app,
  {
    // Sign-in (smithable.auth.yml): its kit and files only when the app has sign-in.
    kit: [
      {
        files: SIGN_IN_KIT,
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
        generated("src/generated/names.server.ts", namesModule(auth)),
        generated("src/generated/names.test.ts", namesTestSource(auth)),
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
        ...(users ? [generated("src/generated/user-choices.server.ts", userChoicesModule())] : []),
        // Invitations and user management, for the users page (see users.ts).
        ...(hasInvitations(ir, auth)
          ? [
              generated(
                "src/generated/users.server.ts",
                usersServerModule(ir, auth, t, people.length > 0),
              ),
              generated("src/generated/users.test.ts", usersTestSource(ir, auth, users)),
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
    // The reservation block, for a model with a capacity (docs/design/booking.md), and Markdown
    // fields' editor and formatter: each only in apps that use it.
    kit: [
      {
        // A list's filters and sort control (marketplace.md §2.2), where a page has them,
        files: ["src/kit/Filters.tsx", "src/kit/date-range.ts"],
        // and the Saved view's tabs (§2.3); a dashboard's period (reports.md §2.4) and a list mail's
        // dates (`when`) take their range from it too.
        // A list of a windowed model filters by where its records stand (show-window.md §5), and a
        // list whose records hold a conversation by what is unread (conversation.md).
        used: ({ ir, auth, ux }) =>
          ir.pages.some(
            (p) =>
              p.filters?.length ||
              p.sortable?.length ||
              (hasSignIn(auth) && p.favorites) ||
              p.period,
          ) ||
          ir.outgoing.some((o) => o.list?.when) ||
          ir.models.some((m) => m.window) ||
          Object.values(ux.pages).some((p) => Object.values(p.lists ?? {}).includes("thread")),
      },
      {
        // Server-side ranges and formula functions are used by several spec sections.
        files: ["src/kit/date-order.ts", "src/kit/filter.ts", "src/kit/formula.ts"],
      },
      {
        // Record forms and controls, including forms in actions and calculators.
        files: [
          "src/kit/Combobox.tsx",
          "src/kit/ConfirmDialog.tsx",
          "src/kit/FieldInput.tsx",
          "src/kit/ModelForm.tsx",
          "src/kit/RecordView.tsx",
          "src/kit/Together.tsx",
          "src/kit/once.server.ts",
          "src/kit/once.ts",
          "src/kit/together.server.ts",
        ],
      },
      {
        // Record searches, filters and CSV formats.
        files: [
          "src/kit/condition.ts",
          "src/kit/csv-read.ts",
          "src/kit/import.server.ts",
          "src/kit/import.ts",
          "src/kit/search.ts",
        ],
      },
      {
        // Account and admin modules, some of which are also used by the app's database.
        files: [
          "src/kit/ActivityLog.tsx",
          "src/kit/AppCard.tsx",
          "src/kit/people-match.ts",
          "src/kit/person-time.server.ts",
        ],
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
          "src/kit/timer-work.server.ts",
        ],
        used: ({ ir }) => hasOutbox(ir),
      },
      {
        // Telling from src/custom code (integrations.md §4.3).
        files: ["src/kit/tell.server.ts"],
        used: ({ ir }) => ir.outgoing.length > 0,
      },
      {
        // Where a reply to a mail goes, from the record (the entry's replyTo).
        files: ["src/kit/reply-to.ts", "src/kit/reply-to.test.ts"],
        used: ({ ir }) => ir.outgoing.some((o) => o.replyTo),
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
          "src/kit/push-browser.ts",
          "src/kit/push-browser.test.ts",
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
        files: ["src/kit/Film.tsx", "src/kit/Movement.tsx"],
        used: ({ options }) =>
          Object.values(options.content?.pages ?? {}).some((page) =>
            Object.values(page.sections ?? {}).some((section) => section.image?.film),
          ),
      },
      {
        // A records section's own picture: only an app with one gets the code that places it.
        files: ["src/kit/LandingPicture.tsx"],
        used: (ctx) => placesPictures(ctx),
      },
      {
        // "Contact the owner" on a record's page (marketplace.md §2.4).
        files: ["src/kit/ContactOwner.tsx", "src/kit/contact.server.ts", "src/kit/contact.test.ts"],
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
        // A record's parts, or a list's records, read one at a time (docs/design/reading-view.md).
        files: ["src/kit/Reading.tsx", "src/kit/turning.ts", "src/kit/sounding.ts"],
        used: ({ ux }) => Object.values(ux.pages).some((p) => p.recordRead || p.listRead),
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
        files: ["src/kit/MergeDialog.tsx", "src/kit/merge-labels.ts"],
        used: ({ ir }) => ir.actions.some((a) => !a.custom && a.merge),
      },
      {
        // Splitting a record (docs/design/intents.md §4): the button, its form and its undo.
        files: ["src/kit/SplitDialog.tsx"],
        used: ({ ir }) => ir.actions.some((a) => !a.custom && a.split),
      },
      {
        // A person's choice to see what is not on show (docs/design/show-window.md §5).
        files: ["src/kit/ShowWindow.tsx"],
        used: ({ ir, auth }) => Boolean(auth && hasSignIn(auth)) && ir.models.some((m) => m.window),
      },
      {
        // The trash (docs/design/trash.md): its page, the notice's Undo, a trashed record's banner.
        files: ["src/kit/Trash.tsx", "src/kit/trash.server.ts"],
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
          "src/kit/voice-options.ts",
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
        files: [
          "src/kit/Ask.tsx",
          "src/kit/Chat.tsx",
          "src/kit/dictation.ts",
          "src/kit/speech-words.ts",
        ],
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
          "src/routes/files/$model.$field.ts",
          "src/routes/files/$model.$id.$field.ts",
        ],
        used: ({ ir }) => hasUploads(ir),
      },
      {
        // One of several: where no field holds several there is nothing for it to answer.
        files: ["src/routes/files/$model.$id.$field.$n.ts"],
        used: ({ ir }) => ir.models.some((m) => m.fields.some((f) => isFiles(f) || isPictures(f))),
      },
      {
        files: ["src/kit/PictureInput.tsx"],
        used: ({ ir }) => ir.models.some((m) => m.fields.some(storesPictures)),
      },
      {
        // The sound control uses the document upload control for its stored file.
        files: ["src/kit/FileInput.tsx"],
        used: ({ ir }) => ir.models.some((m) => m.fields.some(storesFiles)),
      },
      {
        files: ["src/kit/SoundInput.tsx"],
        used: ({ ir }) => ir.models.some((m) => m.fields.some(isSound)),
      },
      {
        files: ["src/kit/bounded-body.ts"],
      },
    ],
    files: ({ ir, t, auth, ux, options }) => [
      generated(
        "src/db/schema.ts",
        schemaModule(ir, auth, ux, options.content, options.keepsPayments),
      ),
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
      ...(neededModels(ir).length
        ? [generated("src/generated/needed.server.ts", neededModule(ir, t))]
        : []),
      ...(ir.payments.length
        ? [generated("src/generated/paid.guard.server.ts", paidModule(ir, options.auth))]
        : []),
      ...(closedLists(ir).length
        ? [generated("src/generated/closed.server.ts", closedModule(ir, t))]
        : []),
      ...(hasOutbox(ir)
        ? [generated("src/generated/outgoing-retention.test.ts", outgoingRetentionTest)]
        : []),
      ...(ir.models.length
        ? [
            generated(
              "src/generated/access.test.ts",
              accessTestSource(
                ir,
                auth,
                viewEntries(ir, options.content).map((o) => o.when.model),
                options.ux,
                undefined,
                saidWorked(ir, options.content),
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
          // When a booking is closed to its owner (appointments.md §10), for server and page.
          ...[closing(model, ir, auth)].flatMap((c) =>
            c ? [generated(`${base}.closes.ts`, closesModule(model, c))] : [],
          ),
          // A name made of parts (docs/design/record-names.md): its function, for server and page.
          ...(named(ir, ux, model)
            ? [generated(`${base}.name.ts`, nameModule(ir, model, t, ux))]
            : []),
          generated(
            `${base}.server.ts`,
            dataModule(model, t, ir, auth, ux, linkedModels(ir, options.content)),
          ),
          generated(useFile(model), recordsModule(model, ir, t, auth)),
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
                generated(`${base}.import.server.ts`, importModule(ir, model, t, auth)),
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
  actions,
  incoming,
  {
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
  timers,
  queries,
  pages,
  plugins,
];

/**
 * Whether a crud list offers chosen rows (pages/list/page.ts): an action that changes records, a
 * merge, a custom action on the rows picked, or delete with sign-in.
 */
function selects(ir: SpecIR, auth: AuthIR): boolean {
  return ir.pages.some(
    (p) =>
      p.pattern.kind === "crud" &&
      (hasSignIn(auth) ||
        standardActions(p, ir).some((a) => !a.copy) ||
        mergeActions(p, ir).length > 0 ||
        ir.actions.some((a) => a.custom && a.rows && p.actions?.includes(a.name))),
  );
}
