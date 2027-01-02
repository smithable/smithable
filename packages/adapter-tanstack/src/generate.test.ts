import { parse } from "@babel/parser";
import {
  type Allowed,
  type AuthIR,
  type ContentIR,
  LANGUAGES,
  modelAccess,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { describe, expect, test } from "vitest";
import {
  customPageFromEdit,
  customPageSource,
  type GeneratedFile,
  generateApp,
} from "./generate.js";
import { openForMailedCode } from "./smoke.js";
import { SURFACE } from "./surface.js";
import { TEMPLATES } from "./templates.gen.js";

const examples = import.meta.glob("../../../examples/*/smithable.yml", {
  query: "?raw",
  import: "default",
  eager: true,
});
const authFiles = import.meta.glob("../../../examples/*/smithable.auth.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const presentationFiles = import.meta.glob("../../../examples/*/smithable.{content,ux}.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

function ir(path: string, text: string): SpecIR {
  const result = validateSpec({ path, text });
  if (!result.ir) throw new Error(`${path} is invalid`);
  return result.ir;
}

function authOf(text: string): AuthIR {
  const result = validateAuth({ path: "smithable.auth.yml", text });
  if (!result.auth) throw new Error("invalid auth file");
  return result.auth;
}

const noSignIn = authOf(
  "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [customers], read: [Customer] }\n",
);
const options = { smithableVersion: "0.0.0", auth: noSignIn };

test("phone card options only change the generated list presentation", () => {
  const path = "../../../examples/crm/smithable.yml";
  const crm = ir(path, examples[path] as string);
  const auth = authOf(authFiles[path.replace("smithable.yml", "smithable.auth.yml")] as string);
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1
pages:
  customers:
    table:
      phone: { fields: [phone, email], mark: none }
`,
    },
    crm,
  ).ux;
  expect(ux?.pages.customers?.phone).toBeDefined();
  const baseline = generateApp(crm, { ...options, auth });
  const custom = generateApp(crm, { ...options, auth, ux });
  const changed = custom.filter((file, i) => file.content !== baseline[i]?.content);
  expect(changed.map((file) => file.path)).toEqual(["src/routes/customers/index.tsx"]);
  expect(changed[0]?.content).toContain('phone={{ fields: ["phone", "email"], mark: "none" }}');
});

test("the error page gives guidance without exposing an unknown message", async () => {
  const root = generateApp(
    ir(
      "smithable.yml",
      "smithable: 0.1\napp: { name: Sample }\nmodels:\n  Customer: { fields: { name: string! } }\npages:\n  customers: { crud: Customer }\n",
    ),
    options,
  ).find((file) => file.path === "src/routes/__root.tsx")?.content;
  expect(root).toContain("errorComponent: ({ error }) => <ErrorNotice {...routeError(error)} />");
  const access: string = "../templates/src/kit/access.ts";
  const words: string = "../templates/src/kit/words.ts";
  const { routeError, AccessDenied } = await import(access);
  const { w } = await import(words);
  const unknown = 'Unexpected {"field":"internalColumn"}';
  expect(routeError(new Error(unknown))).toEqual({
    title: w.errorTitle,
    hint: w.routeErrorNextStep,
  });
  expect(routeError(new AccessDenied(true, unknown))).toEqual({
    kind: "denied",
    title: w.notAllowedTitle,
    message: w.notAllowed,
  });
  expect(routeError(new AccessDenied(false)).message).toBe(w.signInFirst);
  expect(routeError(new AccessDenied(true, w.confirmAddressFirst)).message).toBe(
    w.confirmAddressFirst,
  );
  expect(root).toContain(
    '<ErrorNotice kind="not-found" title={w.notFound} message={w.notFoundNote} />',
  );
});

const generatedExamples = Object.entries(examples)
  .sort()
  .map(([path, text]) => {
    const auth = authOf(authFiles[path.replace("smithable.yml", "smithable.auth.yml")] as string);
    const spec = ir(path, text);
    return { path, text, auth, spec, files: generateApp(spec, { ...options, auth }) };
  });

test("import and record history list the callers their handlers accept across the examples", () => {
  let publicForms = 0;
  let histories = 0;
  for (const { files, auth, spec } of generatedExamples) {
    const sources = new Map(files.map((file) => [file.path, file.content]));
    const { entries } = JSON.parse(sources.get(".smithable/answers.json") ?? "");
    for (const { handler, file, access, source } of entries as {
      handler?: string;
      file?: string;
      access: Allowed;
      source: string;
    }[]) {
      if (!file) continue;
      if (handler === "getHistory") {
        histories++;
        expect(sources.get(file)).toContain('if (viewer?.role !== "admin") return null');
        expect(access).toEqual({ public: false, roles: ["admin"], owner: false });
      } else if (file.endsWith(".import.ts") && handler?.startsWith("import")) {
        expect(sources.get("src/kit/import.server.ts")).toContain(
          "!o.viewer || !allows(o.access, o.viewer)",
        );
        const model = spec.models.find((m) => source === `models.${m.name}`);
        if (!model) throw new Error(source);
        const { create } = modelAccess(model, auth);
        if (create.public) publicForms++;
        expect(access).toEqual({
          public: false,
          roles: create.public ? auth.roles.map((r) => r.name) : create.roles,
          owner: false,
        });
      }
    }
  }
  expect(publicForms).toBeGreaterThan(0);
  expect(histories).toBeGreaterThan(0);
});

function kitReferences(files: GeneratedFile[], auth: AuthIR) {
  const contents = new Map(files.map(({ path, content }) => [path, content]));
  const kit = (path: string) => path.startsWith("src/kit/");
  const visited = new Set<string>();
  const missing = new Set<string>();
  // The runner loads tests directly, including those that ship with the kit.
  const queue = files
    .filter(({ path }) => !kit(path) || /\.test\.[jt]sx?$/.test(path))
    .map(({ path }) => path);
  const follow = (from: string, imported: string, required = true) => {
    const path = imported.startsWith("#/")
      ? `src/${imported.slice(2)}`
      : imported.startsWith(".")
        ? new URL(imported, `https://app.invalid/${from}`).pathname.slice(1)
        : undefined;
    if (!path) return;
    const base = path.replace(/\.jsx?$/, "");
    const target = [
      path,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}/index.ts`,
      `${base}/index.tsx`,
    ].find((candidate) => contents.has(candidate));
    if (target) queue.push(target);
    else if (required && kit(path)) missing.add(`${from}: ${imported}`);
  };
  for (const { module, when } of SURFACE) {
    // The test caller creates a signed-in user and needs the app's user table.
    if (module === "#/kit/testing" && auth.signIn === "none") continue;
    // Some listed modules are promised only when the app has their feature.
    follow("custom-code surface", module, !when);
  }

  while (queue.length) {
    const path = queue.pop() as string;
    if (visited.has(path)) continue;
    visited.add(path);
    const content = contents.get(path) ?? "";
    if (path.endsWith(".css")) {
      for (const [, imported] of content.matchAll(/@import\s+["']([^"']+)["']/g))
        follow(path, imported as string);
    } else if (/\.[cm]?[jt]sx?$/.test(path)) {
      const readImports = (node: unknown): void => {
        if (!node || typeof node !== "object" || !("type" in node)) return;
        if (typeof node.type !== "string") return;
        const source =
          node.type === "TSImportType" && "argument" in node
            ? node.argument
            : /^(ImportDeclaration|ImportExpression|ExportNamedDeclaration|ExportAllDeclaration)$/.test(
                  node.type,
                ) && "source" in node
              ? node.source
              : undefined;
        if (
          source &&
          typeof source === "object" &&
          "value" in source &&
          typeof source.value === "string"
        )
          follow(path, source.value);
        for (const value of Object.values(node)) {
          if (Array.isArray(value)) value.forEach(readImports);
          else readImports(value);
        }
      };
      readImports(
        parse(content, {
          sourceType: "unambiguous",
          plugins: path.endsWith("x") ? ["typescript", "jsx"] : ["typescript"],
          createImportExpressions: true,
        }).program,
      );
    }
  }
  return {
    missing: [...missing].sort(),
    unreachable: files
      .map(({ path }) => path)
      .filter((path) => kit(path) && !visited.has(path))
      .sort(),
  };
}

test.each(generatedExamples)(
  "$path includes exactly the kit files it reaches",
  ({ path, spec, auth }) => {
    const contentPath = path.replace("smithable.yml", "smithable.content.yml");
    const uxPath = path.replace("smithable.yml", "smithable.ux.yml");
    const content = validateContent(
      { path: contentPath, text: presentationFiles[contentPath] as string },
      spec,
      undefined,
      auth,
    );
    const ux = validateUx(
      { path: uxPath, text: presentationFiles[uxPath] as string },
      spec,
      [],
      auth,
    );
    expect(content.content, JSON.stringify(content.diagnostics)).toBeDefined();
    expect(ux.ux, JSON.stringify(ux.diagnostics)).toBeDefined();
    const files = generateApp(spec, { ...options, auth, content: content.content, ux: ux.ux });
    expect(kitReferences(files, auth)).toEqual({ missing: [], unreachable: [] });
  },
);

test("generated outputs match the reviewed files", async () => {
  const directory = "./__snapshots__/generated";
  const existing = new Set(
    Object.keys(
      import.meta.glob("./__snapshots__/generated/**/*.snap", {
        query: "?raw",
        import: "default",
        eager: true,
        exhaustive: true,
      } as { query: "?raw"; import: "default"; eager: true }),
    ),
  );
  const outputs = new Map<
    string,
    Record<string, { zone: string; hash: string; content?: string }>
  >();
  for (const { path, files } of generatedExamples) {
    const example = path.split("/").at(-2) as string;
    for (const file of files) {
      let entries = outputs.get(file.path);
      if (!entries) {
        entries = {};
        outputs.set(file.path, entries);
      }
      expect(entries[example], file.path).toBeUndefined();
      entries[example] = {
        zone: file.zone,
        hash: hash(file.content),
        ...(file.zone === "generated" ? { content: file.content } : {}),
      };
    }
  }
  for (const [path, examples] of outputs) {
    const file = `${directory}/${path}.snap`;
    existing.delete(file);
    const records = Object.entries(examples).map(([example, value]) =>
      JSON.stringify({ path, examples: { [example]: value } }),
    );
    await expect(`${records.join("\n")}\n`).toMatchFileSnapshot(file);
  }
  const state = expect.getState().snapshotState;
  if (state.snapshotUpdateState === "all") {
    for (const file of existing) {
      await state.environment.removeSnapshotFile(
        await state.environment.resolveRawPath(state.testFilePath, file),
      );
    }
  } else {
    expect([...existing].sort(), "snapshots of outputs the generator no longer emits").toEqual([]);
  }
});

describe.each(generatedExamples)("$path", ({ path, text, auth, files }) => {
  test("generation is deterministic: the same spec gives byte-identical files", () => {
    expect(generateApp(ir(path, text), { ...options, auth })).toEqual(files);
  });

  test("the app does not depend on Smithable", () => {
    const pkg = files.find((f) => f.path === "package.json")?.content ?? "";
    expect(pkg).not.toMatch(/smithable/i);
    for (const file of files.filter((f) => /\.(ts|tsx)$/.test(f.path))) {
      expect(file.content, file.path).not.toMatch(/from "@smithable/);
    }
  });

  test("generated files carry the Smithable header", () => {
    for (const file of files.filter((f) => f.zone === "generated" && /\.(ts|tsx)$/.test(f.path))) {
      expect(file.content.startsWith("// Generated by Smithable"), file.path).toBe(true);
    }
  });
});

test("visible text comes from smithable.content.yml when given, never from semantic text", () => {
  const spec = ir(
    "smithable.yml",
    `smithable: 0.1
app: { name: CRM }
models:
  Customer:
    fields:
      name: { type: string!, description: Semantic text for AI; not shown. }
      segment: smb | enterprise
pages:
  customers: { crud: Customer }
`,
  );
  const withoutContent = generateApp(spec, options);
  const customer = (files: typeof withoutContent) =>
    files.find((f) => f.path === "src/generated/customer.ts")?.content ?? "";
  expect(customer(withoutContent)).not.toContain("Semantic text");
  expect(customer(withoutContent)).toContain('label: "Smb"');

  const withContent = generateApp(spec, {
    ...options,
    content: {
      language: "en",
      models: {
        Customer: {
          label: "Client",
          fields: {
            name: { help: "As on the invoice." },
            segment: { values: { smb: "Small business" } },
          },
        },
      },
      pages: { customers: { title: "Our clients" } },
      menus: {},
      actions: {},
      outgoing: {},
    },
  });
  expect(customer(withContent)).toContain('help: "As on the invoice."');
  expect(customer(withContent)).toContain('label: "Small business"');
  expect(customer(withContent)).toContain('pluralLabel: "Clients"');
  const list = withContent.find((f) => f.path === "src/routes/customers/index.tsx")?.content ?? "";
  expect(list).toContain('title={pageUi["customers"].title}');
  const pages = (files: typeof withContent) =>
    files.find((f) => f.path === "src/generated/pages.ts")?.content;
  expect(pages(withContent)).toContain('customers: { title: "Our clients" }');
  expect(list).toContain('w.newOne("client")');
  // A text with quotes is written as a string literal, escaped.
  const quoted = generateApp(spec, {
    ...options,
    content: {
      language: "en",
      models: {},
      pages: { customers: { title: 'Our "best" clients' } },
      menus: {},
      actions: {},
      outgoing: {},
    },
  });
  expect(pages(quoted)).toContain('customers: { title: "Our \\"best\\" clients" }');
});

test("an app without sign-in has no sign-in page, auth client or owners", () => {
  const spec = ir(
    "smithable.yml",
    "smithable: 0.1\napp: { name: Board }\nmodels:\n  Customer: { fields: { name: string! } }\npages:\n  customers: { crud: Customer }\n",
  );
  const files = generateApp(spec, options);
  const paths = files.map((f) => f.path);
  expect(paths).not.toContain("src/routes/sign-in.tsx");
  expect(paths).not.toContain("src/lib/auth-client.ts");
  expect(files.find((f) => f.path === "src/db/schema.ts")?.content).not.toContain("ownerId");
});

// A change to an app never changes what must be installed (a hosted workspace cannot fetch).
test("every app of a stack profile lists the same packages, whatever it uses", () => {
  const dependencies = (spec: SpecIR, auth: AuthIR) =>
    JSON.parse(
      generateApp(spec, { ...options, auth }).find((f) => f.path === "package.json")?.content ??
        "{}",
    ).dependencies;
  const board = dependencies(
    ir(
      "smithable.yml",
      "smithable: 0.1\napp: { name: Board }\nmodels:\n  Customer: { fields: { name: string! } }\npages:\n  customers: { crud: Customer }\n",
    ),
    noSignIn,
  );
  expect(Object.keys(board)).toEqual(Object.keys(board).toSorted());
  for (const [path, text] of Object.entries(examples)) {
    const auth = authOf(authFiles[path.replace("smithable.yml", "smithable.auth.yml")] as string);
    expect(dependencies(ir(path, text as string), auth), path).toEqual(board);
  }
});

test("a required owner gets a user in the access tests, also for a visitor", () => {
  const spec = ir(
    "smithable.yml",
    "smithable: 0.1\napp: { name: Tools }\nmodels:\n  Tool:\n    fields: { name: string!, lender: User! }\n    ownedBy: lender\npages:\n  tools: { crud: Tool }\n",
  );
  const crmAuth = Object.entries(authFiles).find(([path]) => path.includes("/crm/"))?.[1] ?? "";
  const files = generateApp(spec, { ...options, auth: authOf(crmAuth) });
  const test = files.find((f) => f.path === "src/generated/access.test.ts")?.content ?? "";
  expect(test).toContain("lenderId: owner ?? stranger.id");
  // The form may leave it out (for whoever cannot choose someone else): the server fills it.
  const schema = files.find((f) => f.path === "src/generated/tool.schema.ts")?.content ?? "";
  expect(schema).toContain("lenderId: (s) => s.optional(),");
});

test("whose record it is is chosen only by a role that may change everyone's", () => {
  const spec = ir(
    "smithable.yml",
    "smithable: 0.1\napp: { name: Tools }\nmodels:\n  Tool:\n    fields: { name: string!, lender: User, keeper: User }\n    ownedBy: lender\npages:\n  tools: { crud: Tool }\n",
  );
  const crmAuth = Object.entries(authFiles).find(([path]) => path.includes("/crm/"))?.[1] ?? "";
  const files = generateApp(spec, { ...options, auth: authOf(crmAuth) });
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
  // The people to choose from, or null for a viewer who can only make their own: the form then
  // leaves the field out (the server makes them the owner whatever is sent).
  expect(file("src/generated/tool.ts")).toContain(
    "return (!!viewer && (!!viewer.system || toolAccess.write.roles.includes(viewer.role))) ? userChoices(viewer) : null;",
  );
  // A server function never calls another (in a production build the inner call is looked up as a
  // request and not found): the owner choices come from the server-only module.
  expect(file("src/generated/tool.ts")).toContain(
    'import { userChoices } from "./user-choices.server";',
  );
  expect(file("src/generated/user-choices.server.ts")).toContain(
    "export const userChoices = (viewer: Viewer | null) =>",
  );
  // The owner's choices come from it, and another User field's by the same test (T3261): nobody
  // else gets names from the server, and the open list of everyone is gone.
  expect(file("src/routes/tools/new.tsx")).toContain(
    "keeperId: await toolUserOptions(), lenderId: await toolOwnerOptions()",
  );
  expect(file("src/generated/tool.server.ts")).toContain(
    "return allows(toolAccess.write, viewer) && !!(viewer?.system || viewer?.proven) ? userChoices(viewer) : null;",
  );
  expect(file("src/generated/tool.ts")).toContain(
    "export const toolUserOptions = createServerFn().handler(async () => toolData.people(await currentViewer()));",
  );
  expect(files.some((f) => f.path === "src/generated/users.ts")).toBe(false);
});

// With `server.watch` named in the app's vite.config, Studio's preview went on answering Not found
// for a page whose route was on disk, minutes after the route tree named it (T2741: the Studio walk
// failed with it and passed without it). The dev server keeps Vite's own watch settings.
test("the app's dev server keeps Vite's own watch settings", () => {
  expect(TEMPLATES["vite.config.ts"]).not.toMatch(/\bwatch\s*:/);
});

describe("custom pages", () => {
  const path = "../../../examples/crm/smithable.yml";
  const spec = ir(path, examples[path] as string);
  const auth = authOf(authFiles["../../../examples/crm/smithable.auth.yml"] as string);
  const route = (customPages: string[]) =>
    generateApp(spec, { ...options, auth, customPages }).find(
      (f) => f.path === "src/routes/customers/index.tsx",
    )?.content ?? "";

  test("a custom page starts as the generated component, reading the route's data with getRouteApi", () => {
    const source = customPageSource(spec, "customers", { ...options, auth });
    expect(source).toContain('const route = getRouteApi("/customers/");');
    expect(source).toContain("export function CustomersPage() {");
    expect(source).toContain("route.useLoaderData()");
    expect(source).not.toContain("createFileRoute");
    // The component's code is the generated one, with Route replaced by route; without
    // "Export CSV", which calls the route's own server function.
    const generated = route([]);
    expect(source.slice(source.indexOf("export function") + 7)).toBe(
      generated
        .slice(generated.indexOf("function CustomersPage"))
        .replace(/\bRoute\.use/g, "route.use")
        .replace(/\n {8}exportRows=\{[^\n]*/, ""),
    );
  });

  test("with a custom page, the generated route keeps loading, search and access, and renders it", () => {
    const custom = route(["customers"]);
    expect(custom).toContain('import { CustomersPage } from "#/custom/pages/customers";');
    expect(custom).toContain("guardPage(pageAccess");
    expect(custom).toContain("const searchCustomers = createServerFn()");
    expect(custom).not.toContain("function CustomersPage");
  });

  test("a hand edit of the component moves into the custom page; an edit of the route does not", () => {
    const generated = route([]);
    const edited = generated.replace(
      '  const navigate = useNavigate({ from: "/customers/" });',
      '  const navigate = useNavigate({ from: "/customers/" });\n  const total = rows.length;',
    );
    const moved = customPageFromEdit(spec, "customers", { ...options, auth }, edited);
    expect(moved.ok && moved.source).toContain("const total = rows.length;");
    expect(moved.ok && moved.source).not.toMatch(
      /customerData|pageAccess|createFileRoute|searchCustomers/,
    );
    const routeEdit = generated.replace("text(s.q)", "text(s.q, 50)");
    expect(customPageFromEdit(spec, "customers", { ...options, auth }, routeEdit).ok).toBe(false);
  });
});

test("the admins may sign in before the domains or the invitations are asked", () => {
  const crm = Object.entries(examples).find(([path]) => path.includes("/crm/"));
  const auth = Object.entries(authFiles).find(([path]) => path.includes("/crm/"));
  if (!crm || !auth) throw new Error("no CRM");
  const files = generateApp(ir(crm[0], crm[1] as string), {
    ...options,
    auth: authOf(auth[1] as string),
  });
  expect(files.find((f) => f.path === "src/lib/auth.ts")?.content).toContain(
    "function joinRefusal(email: string): string | undefined {\n  // The admins may always sign in, whatever the domains or the invitations say.\n  if (ADMINS.includes(email)) return undefined;\n  if (!ALLOWED_DOMAINS",
  );
});

test("an action checks that the viewer may read every record its input names", () => {
  const crm = Object.entries(examples).find(([path]) => path.includes("/crm/"));
  const auth = Object.entries(authFiles).find(([path]) => path.includes("/crm/"));
  if (!crm || !auth) throw new Error("no CRM");
  const files = generateApp(ir(crm[0], crm[1] as string), {
    ...options,
    auth: authOf(auth[1] as string),
  });
  const action = files.find(
    (f) => f.path === "src/generated/actions/schedule-follow-ups.server.ts",
  )?.content;
  expect(action).toContain("customerData.canRead(viewer, data.customer)");
  expect(action).toContain("return asCaller(viewer, (caller) => run(data, caller));");
});

test("a public catalog at / without a landing page has the site's frame and its kit", () => {
  const spec = `smithable: 0.1
app: { name: Swap shelf }
models:
  Item:
    fields: { title: string! }
pages:
  shelf: { route: /, crud: Item }
`;
  const auth = authOf(
    "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic: { pages: [shelf], read: [Item] }\n",
  );
  const files = generateApp(ir("smithable.yml", spec), { ...options, auth });
  const paths = files.map((f) => f.path);
  expect(paths).toContain("src/kit/Landing.tsx");
  expect(paths).toContain("src/generated/site.ts");
  expect(files.find((f) => f.path === "src/routes/__root.tsx")?.content).toContain(
    "!viewer && visitorRoutes.some(",
  );
});

test("a standard action is generated whole: its module, its server function and a button, never a stub", () => {
  const spec = `smithable: 0.1
app: { name: Status }
models:
  Incident:
    fields: { title: string!, status: open | resolved }
actions:
  resolve:
    on: Incident
    when: { status: open }
    set: { status: resolved }
pages:
  incidents: { crud: Incident, actions: [resolve] }
`;
  const files = generateApp(ir("smithable.yml", spec), options);
  expect(files.map((f) => f.path).filter((p) => p.includes("resolve"))).toEqual([
    "src/generated/actions/resolve.server.ts",
    "src/generated/actions/resolve.ts",
  ]);
  const server = files.find((f) => f.path === "src/generated/actions/resolve.server.ts")?.content;
  expect(server).toContain(
    'if (!resolve_fits(row, viewer)) throw new Error("This cannot be done now.");',
  );
  expect(server).toContain('status: "resolved",');
  const record = files.find((f) => f.path === "src/routes/incidents/$id.tsx")?.content;
  expect(record).toContain("resolve_fits(row, viewer) && (");
  expect(files.some((f) => f.path === "src/kit/ActionButton.tsx")).toBe(true);
});

test("a standard action on records their owners write: each one runs it on their own, a role granted write on anyone's", () => {
  const spec = `smithable: 0.1
app: { name: Studio }
models:
  Booking:
    fields: { status: booked | canceled }
actions:
  cancel:
    on: Booking
    when: { status: booked }
    set: { status: canceled }
pages:
  bookings: { crud: Booking, actions: [cancel] }
`;
  const auth = authOf(
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: all, staff: { pages: all, read: [Booking], write: [Booking] }, member: { pages: all, create: [Booking] } }\ndefaultRole: member\n",
  );
  const files = generateApp(ir("smithable.yml", spec), { ...options, auth });
  const access = files.find((f) => f.path === "src/generated/access.test.ts")?.content ?? "";
  const action = access.slice(access.indexOf('describe("the cancel action"'));
  const block = (role: string) =>
    new RegExp(`test\\(${JSON.stringify(role)}, async \\(\\) => \\{([\\s\\S]*?)\\n  \\}\\);`).exec(
      action,
    )?.[1] ?? "";
  expect(block("member")).toContain("toEqual({ others: false, own: true })");
  expect(block("staff")).toContain("toEqual({ others: true, own: true })");
  expect(block("admin")).toContain("toEqual({ others: true, own: true })");
});

test("tables that refer to each other say their reference's type; an app without pages still type-checks", () => {
  const spec = `smithable: 0.1
app: { name: Garage }
models:
  Job:
    fields: { title: string!, invoice: Invoice }
  Invoice:
    fields: { number: string!, job: Job }
`;
  const files = generateApp(ir("smithable.yml", spec), options);
  const schema = files.find((f) => f.path === "src/db/schema.ts")?.content ?? "";
  expect(schema).toContain("invoiceId: integer().references((): AnySQLiteColumn => invoices.id");
  expect(schema).toContain("type AnySQLiteColumn");
  expect(files.find((f) => f.path === "src/routes/__root.tsx")?.content).not.toContain(
    "pageAccess",
  );
  expect(files.find((f) => f.path === "tests/smoke.spec.ts")?.content).toContain(
    'test("the app starts"',
  );
});

test("the smoke test of the mailed code opens sign-in again when the page did not come up, three times at most", async () => {
  const auth = authOf(authFiles["../../../examples/crm/smithable.auth.yml"] as string);
  const spec = examples["../../../examples/crm/smithable.yml"] as string;
  const smoke = generateApp(ir("smithable.yml", spec), { ...options, auth }).find(
    (f) => f.path === "tests/smoke.spec.ts",
  )?.content;
  const mailedCode = smoke?.split('test("signing in with a code from the outbox"')[1];
  expect(mailedCode).toContain(`${openForMailedCode}\n`);
  expect(smoke).toContain("test.setTimeout(180_000)");
  // The generated steps themselves, on a page whose first loads never hydrate.
  const opened = async (failing: number) => {
    let opens = 0;
    const page = {
      goto: async (url: string) => {
        expect(url).toBe("/sign-in");
        opens++;
      },
      locator: (selector: string) => ({
        waitFor: async () => {
          expect(selector).toBe('body[data-hydrated="true"]');
          if (opens <= failing) throw new Error("not hydrated");
        },
      }),
    };
    const run = Function("page", `return (async () => {${openForMailedCode}})()`) as (
      p: unknown,
    ) => Promise<void>;
    const error = await run(page).then(
      () => undefined,
      (e: Error) => e.message,
    );
    return { opens, error };
  };
  expect(await opened(0)).toEqual({ opens: 1, error: undefined });
  expect(await opened(1)).toEqual({ opens: 2, error: undefined });
  expect(await opened(9)).toEqual({ opens: 3, error: "not hydrated" });
});

/** FNV-1a over the text: enough to notice any change, and runs anywhere. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

test("every app carries the third-party notices, in its image too, and no Smithable code under Smithable's license", () => {
  const ir = validateSpec({ path: "smithable.yml", text: "smithable: 0.1\napp: { name: A }\n" })
    .ir as SpecIR;
  const files = generateApp(ir, { ...options });
  const notice = files.find((f) => f.path === "LICENSES/shadcn-ui.txt")?.content ?? "";
  expect(notice).toContain("MIT License");
  expect(notice).toContain("Copyright (c) 2023 shadcn");
  expect(files.find((f) => f.path === "Dockerfile")?.content).toContain(
    "COPY --from=build /app/LICENSES ./LICENSES",
  );
  expect(files.find((f) => f.path === "README.md")?.content).toContain("## Licenses");
  // Nothing in an app is Apache-licensed engine code: no file imports a Smithable package.
  for (const file of files) expect(file.content, file.path).not.toMatch(/@smithable\//);
});

test("the kit has words in every language the content file may name, and the app gets its own", () => {
  for (const language of LANGUAGES) {
    const file = TEMPLATES[`src/kit/words/${language}.ts`];
    expect(file, language).toBeDefined();
    // The same keys as English, in the same order: a missing one is a build error in the app
    // (`satisfies Words`), and here a reader of the diff sees it at once.
    const keys = (text: string) => [...text.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]);
    expect(keys(file as string)).toEqual(keys(TEMPLATES["src/kit/words/en.ts"] as string));
  }
  const spec = ir(
    "smithable.yml",
    `smithable: 0.1
app: { name: Kundregister }
models:
  Customer:
    fields:
      name: string!
pages:
  customers: { crud: Customer }
`,
  );
  const swedish = generateApp(spec, {
    ...options,
    content: { language: "sv", models: {}, pages: {}, menus: {}, actions: {}, outgoing: {} },
  });
  // Its language's words, chosen at run time (languages.md §4): the Swedish file on its own,
  // with no English beside it to import, and words.ts choosing among the app's languages.
  const sv = swedish.find((f) => f.path === "src/kit/words/sv.ts")?.content ?? "";
  expect(sv).toContain('signIn: "Logga in"');
  expect(sv).not.toContain("./en");
  expect(swedish.some((f) => f.path === "src/kit/words/en.ts")).toBe(false);
  const words = swedish.find((f) => f.path === "src/kit/words.ts")?.content ?? "";
  expect(words).toContain('import { w as sv } from "./words/sv";');
  expect(words).toContain("const BY: Record<string, Words> = { sv };");
  expect(words).toContain('const MAIN = "sv";');
});

test("an action's label from the content file is its button, in the list's row and the selection bar", () => {
  const path = "../../../examples/status/smithable.yml";
  const status = ir(path, examples[path] as string);
  const auth = authOf(authFiles[path.replace("smithable.yml", "smithable.auth.yml")] as string);
  const files = generateApp(status, {
    ...options,
    auth,
    content: {
      language: "sv",
      models: {},
      pages: {},
      menus: {},
      actions: { resolve: { label: "Åtgärdad" } },
      outgoing: {},
    },
  });
  const list = files.find((f) => f.path === "src/routes/incidents/index.tsx")?.content ?? "";
  expect(list).toContain('label="Åtgärdad"');
  expect(list).toContain('label: "Åtgärdad"');
  expect(list).not.toContain('label="Resolve"');
});

test("in an app of several languages each person's own is kept, and their mails are in it", () => {
  const path = "../../../examples/booking/smithable.yml";
  const auth = authOf(authFiles[path.replace("smithable.yml", "smithable.auth.yml")] as string);
  const empty = { models: {}, pages: {}, menus: {}, actions: {}, outgoing: {} };
  const content = {
    ...empty,
    language: "en",
    languages: ["sv"],
    translations: { sv: { ...empty, language: "sv" } },
  } as unknown as ContentIR;
  const files = generateApp(ir(path, examples[path] as string), { ...options, auth, content });
  const file = (p: string) => files.find((f) => f.path === p)?.content ?? "";
  expect(file("src/db/schema.ts")).toContain("  language: text(),\n  role:");
  // A tab's title is read in the page's language, with tx imported where it is used.
  const pages = file("src/generated/pages.ts");
  expect(pages).toContain("${tx(ui.title)} · ${app.name}");
  expect(pages).toContain('import { tx } from "#/kit/words";');
  const lib = file("src/lib/auth.ts");
  expect(lib).toContain('language: { type: "string", required: false, input: false }');
  expect(lib).toContain("language: OFFERED.others.includes(language()) ? language() : null");
  expect(file("src/generated/my-language.ts")).toContain(
    "export const saveLanguage = createServerFn",
  );
  expect(file("src/start.ts")).toContain(
    "auth.api.getSession({ headers: request.headers }))?.user.language",
  );
  const outgoing = file("src/generated/outgoing.server.ts");
  expect(outgoing).toContain("language: schema.user.language");
  expect(outgoing).toContain(
    'const groups = byLanguage(roleMail(entry.to(tx, {}), entry.role, "example.com"));',
  );
  expect(outgoing).toContain("for (const [spoken, to] of groups) speaking(spoken, () => {");
  // Inside the language's callback a `continue` does not parse (the app's every page failed).
  const opened = outgoing
    .slice(outgoing.indexOf("export function outgoing("))
    .split("speaking(spoken, () => {");
  expect(opened).toHaveLength(2);
  const closed = (opened[1] ?? "").split("\n      });");
  expect(closed).toHaveLength(2);
  const inside = closed[0] ?? "";
  expect(inside).toContain("queueMail(");
  expect(inside).not.toMatch(/\bcontinue\b/);
  // Nobody in the role is no language to send in: the line in Activity comes before the loop.
  expect(opened[0]).toContain("if (!groups.size && entry.role) mailedNobody(");
  // With payments the lines stand in tellOne, for one entry: opened and closed there as well.
  const booking = (examples[path] as string).replace(
    "      session: Session!  unique",
    "      fee: money\n      due: bool\n      session: Session!  unique",
  );
  const paid = `${booking}\npayments:\n  fee: { on: Booking, amount: fee, when: { due: true } }\n`;
  const paying = generateApp(ir(path, paid), { ...options, auth, content });
  const told = paying.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  const tellOne = /function tellOne\([\s\S]*?\n}\n/.exec(told)?.[0] ?? "";
  expect(tellOne.split("speaking(spoken, () => {")).toHaveLength(2);
  expect(tellOne.split("\n      });")).toHaveLength(2);
  expect(tellOne).not.toMatch(/\bcontinue\b|\bconst to = /);
  // An app in one language is as it was: no column, no switch to keep.
  const one = generateApp(ir(path, examples[path] as string), { ...options, auth });
  expect(one.find((f) => f.path === "src/db/schema.ts")?.content).not.toContain("language: text()");
  expect(one.some((f) => f.path === "src/generated/my-language.ts")).toBe(false);
});

// T3261: a list's person filter reads the people from the model's data, behind its rule, so the
// route imports neither the database nor asc for it (they were left unused, and type-check failed).
test("a list's person filter takes the people from its model, importing nothing for them", () => {
  const path = "../../../examples/support/smithable.yml";
  const spec = ir(path, examples[path] as string);
  const auth = authOf(authFiles["../../../examples/support/smithable.auth.yml"] as string);
  const route =
    generateApp(spec, { ...options, auth }).find((f) => f.path === "src/routes/cases/index.tsx")
      ?.content ?? "";
  expect(route).toContain("assignee: supportCaseData.people(viewer) ?? []");
  expect(route).not.toMatch(/import \{ db \} from "#\/db"/);
  expect(route).not.toMatch(/import \{[^}]*\basc\b[^}]*\} from "drizzle-orm"/);
});
