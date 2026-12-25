import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  CutOffAnswerError,
  DeclinedAnswerError,
  draftProjectByOperations,
  FailedAnswerError,
  PausedError,
  type Provider,
  pickPictures,
  type Usage,
} from "@smithable/ai";
import { type SpecIR, YamlEditor } from "@smithable/core";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { cardFiles } from "./card.js";
import { generationBudget } from "./generation-budget.js";
import { extractImageContexts } from "./image-context.js";
import { templateKitRevision } from "./maintenance.js";
import { extractSiteFacts } from "./site-facts.js";
import { projectSitePersonal } from "./site-personal.js";
import { tempDir } from "./test-dir.js";
import { VERSION } from "./version.js";
import { repairWebsiteCopy } from "./website-copy.js";
import { prepareWebsiteContext, websitePictures } from "./website-generation.js";
import { digest, parseWebsiteInput } from "./website-input.js";

const library = vi.hoisted(() => ({ pictures: [] as unknown[] }));
vi.mock("./pictures.js", async (original) => ({
  ...(await original<object>()),
  addLibraryPictures: async () => library.pictures,
}));
afterEach(() => {
  library.pictures = [];
});
const io = { out: () => {}, err: () => {} };
const url = "https://business.example/";
test("full imports without a language tag use the home page before other crawled pages", async () => {
  const source = input();
  source.options = { contentMode: "full" };
  const texts = [
    "Här har vi en liten salong och du kan boka ett besök hos oss.",
    "Here is our menu and what we have for you. ".repeat(20),
  ];
  source.sourceCorpus.pages = texts.map((text, index) => ({
    id: `p${index + 1}`,
    text,
    sha256: digest(text),
  }));
  const context = await prepareWebsiteContext(source, false, [], () => {});
  expect(context.language).toBe("sv");
  expect(context.languageReason).toBe("home page text");
  expect(context.description).toContain(texts[0]);
  expect(context.description).toContain(texts[1]);
});

function input(
  html = '<meta property="og:site_name" content="Harbour"><img src="/room.jpg" alt="Room">',
  address = url,
) {
  const name = /<meta property="og:site_name" content="([^"]+)"/.exec(html)?.[1];
  const business = name
    ? `<script type="application/ld+json">${JSON.stringify({ "@type": "LocalBusiness", name, url: address, telephone: "+3581812345", email: "a@example.test" })}</script>`
    : "";
  const value = {
    version: 1 as const,
    facts: extractSiteFacts(
      `${html}${business}<a href="tel:+3581812345">Call</a><a href="mailto:a@example.test">Mail</a>`,
      address,
    ),
    images: extractImageContexts(html, address, "p1"),
    sourceCorpus: {
      version: 1 as const,
      pages: [
        {
          id: "p1",
          text: "Private source prose never sent to image interpretation",
          sha256: digest("Private source prose never sent to image interpretation"),
        },
      ],
    },
    originals: [],
    authorization: { id: "auth", site: address, images: false },
  };
  const personalMap = projectSitePersonal({
    ...value,
    pages: [{ id: "p1", url: address, html: `${html}${business}` }],
  }).personalMap;
  return parseWebsiteInput({ ...value, personalMap });
}
const ir = {
  pages: [
    {
      id: "home",
      pattern: {
        kind: "landing",
        sections: [
          { kind: "hero", name: "hero" },
          { kind: "gallery", name: "gallery" },
        ],
      },
    },
  ],
} as SpecIR;
const files = (): Record<string, string> => ({
  "smithable.content.yml": JSON.stringify({
    logo: { src: "invented-logo.svg" },
    pages: { home: { hero: { title: "Harbour", image: { src: "invented.jpg" } } } },
  }),
});
test("website pictures remove unprovenanced logos and use an explicit neutral placeholder", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {}),
    content = files();
  const selected = await websitePictures({ context, files: content, ir, io });
  expect(selected.assets).toHaveLength(1);
  expect(selected.assets[0]).toMatchObject({
    source: { kind: "placeholder" },
    factualPhotoReview: false,
    concept: false,
  });
  const text = new YamlEditor(content["smithable.content.yml"] ?? "").get([]) as {
    pages: { home: { hero: Record<string, unknown>; gallery: { items: unknown[] } } };
  };
  expect(JSON.stringify(text)).not.toContain("invented");
  // The gallery is nothing without a picture and takes the placeholder; the hero is its text.
  expect(JSON.stringify(text.pages.home.gallery)).toContain("Image placeholder");
  expect(text.pages.home.hero).toEqual({
    title: "Harbour",
    eyebrow: "People and contact details are samples",
  });
});
test("a hero with no picture of the business or of its subject stays plain: no placeholder, its text and the sample notice kept (T3205)", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {}),
    content = files();
  const heroOnly = {
    pages: [
      { id: "home", pattern: { kind: "landing", sections: [{ kind: "hero", name: "hero" }] } },
    ],
  } as SpecIR;
  const selected = await websitePictures({ context, files: content, ir: heroOnly, io });
  expect(selected).toEqual({ pictures: [], assets: [] });
  const text = new YamlEditor(content["smithable.content.yml"] ?? "").get([]);
  expect(text).toEqual({
    pages: {
      home: { hero: { title: "Harbour", eyebrow: "People and contact details are samples" } },
    },
  });
});
test("a CC0 library photograph remains a visibly labelled concept requiring factual review", async () => {
  library.pictures = [
    {
      file: "hero.png",
      bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      alt: "Concept room",
      generated: false,
      sourceUrl: "https://library.example/photo",
      credit: { author: "Artist", licence: "CC0" },
    },
  ];
  const context = await prepareWebsiteContext(input(), false, [], () => {}),
    content = files();
  const selected = await websitePictures({ context, files: content, ir, io });
  expect(selected.assets[0]).toMatchObject({
    source: { kind: "library", licence: "CC0" },
    concept: true,
    factualPhotoReview: true,
  });
  expect(content["smithable.content.yml"]).toContain("Concept image");
  expect(content["smithable.content.yml"]).toContain("People and contact details are samples");
  expect(selected.pictures[0]?.file).toMatch(/^library\/[a-f0-9]{64}\.png$/);
});
test("optional interpretation is opt-in and receives metadata without the source corpus or image bytes", async () => {
  let calls = 0,
    prompt = "";
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async (request) => {
      calls++;
      prompt = request.user;
      return { text: '{"interpretations":[]}', model: "fixture", inputTokens: 1, outputTokens: 1 };
    },
  };
  await prepareWebsiteContext(input(), false, [provider], () => {});
  expect(calls).toBe(0);
  await prepareWebsiteContext(input(), true, [provider], () => {});
  expect(calls).toBe(1);
  expect(prompt).toContain("Room");
  expect(prompt).not.toContain("Private source prose");
  expect(prompt).not.toContain("base64");
  expect(prompt).not.toContain("business.example");
});

test("owner fallback uses no ambiguous site facts, imagery or name", async () => {
  const source = input();
  source.facts.ambiguous = true;
  await expect(prepareWebsiteContext(source, false, [], () => {})).rejects.toThrow("too little");
  const notes: string[] = [];
  const context = await prepareWebsiteContext(
    source,
    true,
    [],
    (message) => notes.push(message),
    "A community events calendar",
    true,
  );
  expect(context.description).toBe("A community events calendar");
  expect(context.images).toEqual([]);
  expect(context.input.originals).toEqual([]);
  expect(context.input.sourceCorpus).toEqual(source.sourceCorpus);
  expect(notes).toHaveLength(1);
});

test("gallery-only layouts still receive a neutral image when the library is disabled", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {}),
    content = files();
  content["smithable.content.fr-CA.yml"] = "# intentionally empty\n";
  const gallery = {
    pages: [
      {
        id: "home",
        pattern: { kind: "landing", sections: [{ kind: "gallery", name: "gallery" }] },
      },
    ],
  } as SpecIR;
  const result = await websitePictures({
    context,
    files: content,
    ir: gallery,
    io,
    allowLibrary: false,
  });
  expect(result.assets[0]?.source.kind).toBe("placeholder");
  expect(content["smithable.content.yml"]).toContain("Image placeholder");
  expect(content["smithable.content.fr-CA.yml"]).toBe("# intentionally empty\n");
});

test("every model boundary replaces known source identifiers in keys, repairs and returned JSON", async () => {
  const source = input(
    '<meta property="og:site_name" content="Jane Doe"><img src="/staff.jpg" alt="Portrait of owner Jane Doe">',
  );
  const context = await prepareWebsiteContext(source, false, [], () => {});
  const requests: unknown[] = [];
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async (request) => {
      requests.push(request);
      return {
        text: JSON.stringify({ caption: "Jane Doe", code: "// Jane Doe\nconst value = 1;" }),
        model: "fixture",
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  };
  const { websitePrivateProviders, replaceWebsitePersonalFiles } = await import(
    "./website-generation.js"
  );
  const wrapped = websitePrivateProviders([provider], context.personalMap)[0];
  if (!wrapped) throw new Error("fixture provider missing");
  const result = await wrapped.complete({
    system: "Repair Jane Doe output",
    user: "Jane Doe a@example.test +3581812345 https://business.example/",
    schema: { properties: { "Jane Doe": { type: "string" } } },
    repair: true,
  });
  expect(JSON.stringify(requests)).not.toContain("Jane Doe");
  expect(JSON.stringify(requests)).not.toContain("a@example.test");
  expect(JSON.stringify(requests)).not.toContain("+3581812345");
  expect(JSON.stringify(requests)).not.toContain("business.example");
  const answer = JSON.parse(result.text);
  expect(answer.caption).not.toContain("Jane Doe");
  expect(answer.code).toContain("\nconst value = 1;");
  const files = replaceWebsitePersonalFiles(
    {
      "smithable.yml": "app:\n  name: Jane Doe\n  description: Jane Doe welcomes you\n",
      "smithable.content.yml": JSON.stringify({
        body: '[Write](mailto:a%40example.test) <a href="tel:+3581812345">Call</a>',
        ctaUrl: "https://openstreetmap.org/?query=Jane%20Doe",
        pages: { home: { hero: { title: "Jane Doe" } } },
        contact: {
          href: "mailto:a@example.test",
          phone: { href: "tel:+3581812345" },
          map: { href: "https://maps.google.com/?q=Jane%20Doe" },
        },
      }),
    },
    context,
  );
  const spec = new YamlEditor(files["smithable.yml"] ?? "").get([]) as {
    app: { name: string; description: string };
  };
  expect(spec.app.name).toBe("Jane Doe");
  expect(spec.app.description).not.toContain("Jane Doe");
  const content = new YamlEditor(files["smithable.content.yml"] ?? "").get([]);
  expect(JSON.stringify(content)).not.toContain("Jane Doe");
  expect(JSON.stringify(content)).not.toContain("mailto:");
  expect(JSON.stringify(content)).not.toContain("tel:");
  expect(JSON.stringify(content)).not.toContain("maps.google");
  expect(files["smithable.website.json"]).toContain("sampleFields");
  expect(files["smithable.website.json"]).not.toContain("Jane Doe");
  const footer = replaceWebsitePersonalFiles(
    {
      "smithable.content.yml":
        "pages:\n  home:\n    footer:\n      items:\n        - title: Write to us\n          link: mailto:a@example.test\n        - title: Call\n          link: tel:+3581812345\n        - title: About\n          link: /about\n",
    },
    context,
  );
  // A scrubbed contact link would be a bare "#", which the content refuses: the item keeps its
  // text and loses the link (T2629).
  expect(new YamlEditor(footer["smithable.content.yml"] ?? "").get([])).toEqual({
    pages: {
      home: {
        footer: {
          items: [{ title: "Write to us" }, { title: "Call" }, { title: "About", link: "/about" }],
        },
      },
    },
  });
});

test("fallback instructions are sanitized and full mode actually includes instructed source prose", async () => {
  const source = input(
    '<meta property="og:site_name" content="Harbour"><img src="/staff.jpg" alt="Portrait of owner Jane Doe">',
  );
  source.facts.ambiguous = true;
  const fallback = await prepareWebsiteContext(
    source,
    false,
    [],
    () => {},
    "Make a calendar for Jane Doe at a@example.test",
    true,
  );
  expect(fallback.description).not.toContain("Jane Doe");
  expect(fallback.description).not.toContain("a@example.test");
  source.facts.ambiguous = false;
  source.options = { contentMode: "full" };
  const full = await prepareWebsiteContext(source, false, [], () => {});
  expect(full.contentMode).toBe("full");
  expect(full.description).toContain("Private source prose never sent to image interpretation");
  expect(full.description).toContain("a@example.test");
});

test("the final artifact pass replaces content leaves but refuses unsafe program rewrites", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const { replaceWebsitePersonalArtifacts } = await import("./website-generation.js");
  const dir = tempDir("website-personal-output-");
  writeFileSync(
    join(dir, "smithable.content.yml"),
    "contact:\n  email: a@example.test\n  phone: +3581812345\n",
  );
  replaceWebsitePersonalArtifacts(dir, context);
  expect(readFileSync(join(dir, "smithable.content.yml"), "utf8")).not.toContain("a@example.test");
  mkdirSync(join(dir, "src"));
  const program = "// a@example.test\nexport const value = 1;\n";
  writeFileSync(join(dir, "src", "app.ts"), program);
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).toThrow("source contact details");
  expect(readFileSync(join(dir, "src", "app.ts"), "utf8")).toBe(program);
});

test("sample mode omits known staff portraits while full instruction retains authorized originals", async () => {
  const source = input(
    '<meta property="og:site_name" content="Harbour"><img src="/staff.jpg" alt="Staff portrait of owner Jane Doe">',
  );
  const image = source.images[0];
  if (!image) throw new Error("fixture image missing");
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  source.authorization.images = true;
  source.originals = [
    {
      id: image.id,
      mediaType: "image/png",
      sha256: digest(bytes),
      base64: bytes.toString("base64"),
      authorizationId: "auth",
    },
  ];
  const sample = await prepareWebsiteContext(source, false, [], () => {});
  const selected = await websitePictures({
    context: sample,
    files: files(),
    ir,
    io,
    allowLibrary: false,
  });
  expect(selected.assets.some((asset) => asset.source.kind === "original")).toBe(false);
  source.options = { contentMode: "full" };
  const full = await prepareWebsiteContext(source, false, [], () => {});
  const original = await websitePictures({
    context: full,
    files: files(),
    ir,
    io,
    allowLibrary: false,
  });
  expect(original.assets[0]?.source).toMatchObject({ kind: "original", url: image.src });
});

// One generated app for the two provenance tests below: making and checking it is most of their
// time, so each test has its own share.
const provenanceDirs: string[] = [];
afterAll(() => {
  for (const dir of provenanceDirs) rmSync(dir, { recursive: true, force: true });
});
let provenance: ReturnType<typeof provenanceApp> | undefined;
const sharedProvenance = () => {
  if (!provenance) provenance = provenanceApp();
  return provenance;
};
async function provenanceApp() {
  const { loadSpec } = await import("./validate.js");
  const { replaceWebsitePersonalArtifacts } = await import("./website-generation.js");
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Jane Doe"><script type="application/ld+json">[{"@type":"Person","name":"Anna Page"},{"@type":"Person","name":"Will Smith"},{"@type":"Person","name":"Rose Hill"}]</script>',
    ),
    false,
    [],
    () => {},
  );
  for (const name of ["Anna Page", "Will Smith", "Rose Hill"])
    expect(context.personalMap.entries.some((entry) => entry.original === name)).toBe(true);
  context.authoritativeAdmin = "a@example.test";
  // The smallest app with the identity in its name, a typed model and ordinary-word fields: a
  // starter's whole app took ten seconds to check six times, most of it in kit files.
  const dir = mkdtempSync(join(tmpdir(), "website-identity-compile-"));
  provenanceDirs.push(dir);
  const starter = {
    "smithable.yml": `# This page will keep a rose note.
smithable: 0.1
app:
  name: Jane Doe
  description: This page will show rose collections.
models:
  MemberDetails:
    fields: { name: string! }
  Service:
    fields: { name: string!, member: MemberDetails, page: string, will: string, rose: string }
pages:
  services: { crud: Service }
`,
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn:\n  providers: [email]\ndefaultAccess: shared\nadmins: [a@example.test]\n",
  };
  for (const [file, text] of Object.entries(starter)) writeFileSync(join(dir, file), text);
  mkdirSync(join(dir, "public"));
  const { replaceWebsitePersonalFiles } = await import("./website-generation.js");
  const primary = Object.fromEntries(
    Object.keys(starter).map((file) => [file, readFileSync(join(dir, file), "utf8")]),
  );
  for (const [file, text] of Object.entries(replaceWebsitePersonalFiles(primary, context)))
    writeFileSync(join(dir, file), text);
  const primarySpec = readFileSync(join(dir, "smithable.yml"), "utf8");
  expect(primarySpec).toContain("# This page will keep a rose note.");
  expect(primarySpec).toContain("This page will show rose collections.");
  const loaded = loadSpec(dir, io);
  if (!loaded.ir || !loaded.auth) throw new Error("fixture spec invalid");
  const { generate } = await import("./generate.js");
  const shell = await import("./io.js");
  const commands: string[] = [];
  const exec = vi.spyOn(shell, "exec").mockImplementation((command, args) => {
    commands.push([command, ...args].join(" "));
    return 0;
  });
  const execQuiet = vi.spyOn(shell, "execQuiet").mockImplementation((command, args) => {
    commands.push([command, ...args].join(" "));
    return 0;
  });
  try {
    expect(await generate(dir, io, { tools: true, force: false, installed: true })).toBe(0);
  } finally {
    exec.mockRestore();
    execQuiet.mockRestore();
  }
  expect(commands.some((command) => command.includes("drizzle-kit"))).toBe(true);
  expect(commands.some((command) => command.includes("tsr"))).toBe(true);
  expect(commands.some((command) => command.includes("install"))).toBe(false);
  return { dir, context, replaceWebsitePersonalArtifacts };
}

test("pure compiler provenance permits typed identity in the whole compiled app", async () => {
  const { dir, context, replaceWebsitePersonalArtifacts } = await sharedProvenance();
  expect(() => replaceWebsitePersonalArtifacts(dir, context, true)).not.toThrow();
  expect(readFileSync(join(dir, "src/generated/service.ts"), "utf8")).toContain("page");
  expect(readFileSync(join(dir, "src/generated/service.ts"), "utf8")).toContain("will");
  expect(readFileSync(join(dir, "src/generated/service.ts"), "utf8")).toContain("rose");
  // Last resort (2026-11-08): it checks every file of a whole generated app for a false
  // positive, which is its claim; about 1.3 s alone, over 5 s under a gate's load. Checking one
  // file of each kind instead is open (A's backlog).
});

test("pure compiler provenance rejects identity injected into compiler, custom and public files", async () => {
  const { dir, context, replaceWebsitePersonalArtifacts } = await sharedProvenance();
  // Each injected file is checked beside the spec files alone, after the same file without the
  // injection passed there: a file's check does not depend on the others, and the whole app is
  // checked in the test above.
  const injected = (file: string, clean: string, added: string) => {
    const alone = tempDir("website-identity-injected-");
    for (const name of ["smithable.yml", "smithable.auth.yml"])
      writeFileSync(join(alone, name), readFileSync(join(dir, name), "utf8"));
    mkdirSync(dirname(join(alone, file)), { recursive: true });
    writeFileSync(join(alone, file), clean);
    expect(() => replaceWebsitePersonalArtifacts(alone, context, true)).not.toThrow();
    writeFileSync(join(alone, file), `${clean}${added}`);
    expect(() => replaceWebsitePersonalArtifacts(alone, context, true)).toThrow(
      "source contact details",
    );
    return readFileSync(join(alone, file), "utf8");
  };
  const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
  expect(injected("smithable.yml", spec, "# Jane Doe a@example.test\n")).toContain("# Jane Doe");
  const authSource = readFileSync(join(dir, "src/lib/auth.ts"), "utf8");
  expect(authSource).toContain("a@example.test");
  injected("src/lib/auth.ts", authSource, '\nexport const publicContact="a@example.test";\n');
  const app = readFileSync(join(dir, "src/generated/app.ts"), "utf8");
  injected("src/generated/app.ts", app, '\nexport const customerName = "Jane Doe";\n');
  injected(
    "src/custom/page.ts",
    "// Generated by Smithable from smithable.yml. Do not edit: this file is overwritten on every change.\n",
    'export const person="Jane Doe";',
  );
  injected("public/person.html", "<p>A page</p>", "<p>Jane Doe</p>");
});

test("exact compiler output: the engine's own words pass, a lone name in a label stops (T3660)", async () => {
  const {
    programHasPersonalText,
    replaceWebsitePersonalArtifacts,
    replaceWebsitePersonalFiles,
    withoutFixedWords,
  } = await import("./website-generation.js");
  const { personalReplacer } = await import("./website-personal-files.js");
  const { loadSpec } = await import("./validate.js");
  const { generateApp } = await import("@smithable/adapter-tanstack");
  // "Test" as a person's name, as a site's menu word became one: the engine's package.json says
  // "playwright test". Torvald is a person the app may be about.
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Jane Doe"><script type="application/ld+json">[{"@type":"Person","name":"Torvald Lindgren"},{"@type":"Person","name":"Theory Test"}]</script>',
    ),
    false,
    [],
    () => {},
  );
  for (const name of ["Torvald Lindgren", "Theory Test"])
    expect(context.personalMap.entries.some((entry) => entry.original === name)).toBe(true);
  const plain = {
    model: "Service",
    field: "note",
    choice: "open",
    page: "services",
    role: "helper",
    action: "finish",
    description: "A shop.",
  };
  const check = (change: Partial<typeof plain>, added = "") => {
    const v = { ...plain, ...change };
    const dir = tempDir("website-exact-");
    mkdirSync(join(dir, "public"));
    const cleaned = replaceWebsitePersonalFiles(
      {
        "smithable.yml": `smithable: 0.1
app: { name: Shop, description: ${v.description} }
models:
  ${v.model}:
    fields: { name: string!, ${v.field}: string, state: ${v.choice} | closed }
actions:
  ${v.action}: { on: ${v.model}, set: { state: closed } }
pages:
  ${v.page}: { crud: ${v.model} }
`,
        "smithable.auth.yml": `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
admins: [boss@example.com]
roles:
  ${v.role}: { pages: [${v.page}] }
`,
      },
      context,
    );
    const write = (file: string, text: string) => {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    };
    for (const [file, text] of Object.entries(cleaned)) write(file, text);
    const { ir, auth, content, ux } = loadSpec(dir, io);
    if (!ir || !auth) throw new Error("fixture spec invalid");
    replaceWebsitePersonalArtifacts(dir, context, true);
    const files = generateApp(ir, {
      smithableVersion: VERSION,
      kitRevision: templateKitRevision,
      auth,
      cardFiles: cardFiles(dir, content ?? {}),
      ...(content ? { content } : {}),
      ...(ux ? { ux } : {}),
    });
    for (const file of files)
      write(file.path, file.path === "package.json" ? file.content + added : file.content);
    const source = readFileSync(join(dir, "package.json"), "utf8");
    if (!added) expect(source).toContain("playwright test");
    replaceWebsitePersonalArtifacts(dir, context, true);
    return cleaned["smithable.yml"];
  };
  expect(() => check({})).not.toThrow();
  // Full names and contact details stop even where no input holds a word of them.
  const replace = personalReplacer(context.personalMap);
  const fixed = withoutFixedWords("shop service", context.personalMap);
  const stops = (text: string) =>
    programHasPersonalText(`export const a = ${JSON.stringify(text)};`, "src/a.ts", replace, fixed);
  for (const text of ["playwright test", "Torvald"]) expect(stops(text), text).toBe(false);
  for (const text of ["Ask Torvald Lindgren", "Theory Test", "a@example.test", "+3581812345"])
    expect(stops(text), text).toBe(true);
  // The same words in a file that is not the compiler's, byte for byte, are read strictly.
  expect(() => check({}, "\n")).toThrow("source contact details (package.json)");
  // Visible text loses the name before anything is compiled.
  expect(check({ description: "Ask Torvald for help." })).not.toContain("Torvald");
  for (const label of [
    { model: "Torvald" },
    { field: "torvald" },
    { choice: "torvald" },
    { page: "torvald" },
    { role: "torvald" },
    { action: "torvald" },
  ])
    expect(() => check(label), JSON.stringify(label)).toThrow("source contact details");
  // The engine's word stops too once the app uses it: which of the two a string holds is not known.
  expect(() => check({ page: "test" })).toThrow("source contact details");
});

test("JSON sample records remain valid JSON and all embedded contact actions are inert", async () => {
  const context = await prepareWebsiteContext(
    input('<meta property="og:site_name" content="Jane Doe">'),
    false,
    [],
    () => {},
  );
  const { replaceWebsitePersonalFiles } = await import("./website-generation.js");
  const output = replaceWebsitePersonalFiles(
    {
      "samples/Customer.json": JSON.stringify([
        {
          name: "Jane Doe",
          link: "mailto:a@example.test",
          body: "[Call](tel:+3581812345)",
          ctaUrl: "https://waze.com/?q=Jane%20Doe",
        },
      ]),
    },
    context,
  );
  const source = output["samples/Customer.json"];
  if (!source) throw new Error("fixture sample missing");
  expect(() => JSON.parse(source)).not.toThrow();
  expect(source).not.toMatch(/Jane Doe|mailto:|tel:|waze\.com/);
  expect(JSON.parse(output["smithable.website.json"] ?? "{}").sampleFields.length).toBeGreaterThan(
    0,
  );
});

test("response key collisions fail closed instead of falling back to duplicate JSON keys", async () => {
  const context = await prepareWebsiteContext(
    input('<meta property="og:site_name" content="Jane Doe">'),
    false,
    [],
    () => {},
  );
  const replacement = context.personalMap.entries.find(
    (entry) => entry.original === "Jane Doe",
  )?.replacement;
  if (!replacement) throw new Error("fixture replacement missing");
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async () => ({
      text: JSON.stringify({ "Jane Doe": 1, [replacement]: 2 }),
      model: "fixture",
      inputTokens: 1,
      outputTokens: 1,
    }),
  };
  const { websitePrivateProviders } = await import("./website-generation.js");
  const wrapped = websitePrivateProviders([provider], context.personalMap)[0];
  if (!wrapped) throw new Error("fixture provider missing");
  await expect(
    wrapped.complete({ system: "Return JSON", user: "Return values", schema: {} }),
  ).rejects.toThrow("could not finish");
});

test("public nested build and dist folders cannot hide source identities", async () => {
  const context = await prepareWebsiteContext(
    input('<meta property="og:site_name" content="Jane Doe">'),
    false,
    [],
    () => {},
  );
  const { replaceWebsitePersonalArtifacts } = await import("./website-generation.js");
  for (const folder of ["build", "dist"]) {
    const dir = tempDir("website-public-personal-");
    mkdirSync(join(dir, "public", folder), { recursive: true });
    writeFileSync(join(dir, "public", folder, "person.html"), "<p>Jane Doe</p>");
    expect(() => replaceWebsitePersonalArtifacts(dir, context)).toThrow("source contact details");
  }
});

test("Person-only sample input refuses before optional calls; full sparse portfolios use substantive instructed prose", async () => {
  const { siteBundleResult } = await import("./site-bundle.js");
  const prose =
    "I make handmade objects and share a changing collection of sketches stories notes photographs projects ideas materials experiments workshops and other things from my everyday creative practice.";
  const personal = (rich: boolean) => {
    const html = `<meta property="og:site_name" content="Jane Doe"><script type="application/ld+json">{"@type":"Person","name":"Jane Doe"}</script><p>${prose}</p><img src="/portrait.jpg" alt="Portrait Jane Doe">${rich ? '<a href="tel:+3581812345">Call</a><a href="mailto:a@example.test">Mail</a><a href="/work">Work</a>' : ""}`;
    const bytes = Buffer.byteLength(html);
    const reading = siteBundleResult({
      version: 1,
      startUrl: url,
      pages: [{ id: "person", url, html, bytes, depth: 0, fetchedAt: new Date().toISOString() }],
      crawl: { pages: 1, bytes, elapsedMs: 1, diagnostics: [] },
    });
    return parseWebsiteInput({
      version: 1,
      facts: reading.facts,
      images: reading.images,
      personalMap: reading.personalMap,
      sourceCorpus: reading.sourceCorpus,
      originals: [],
      authorization: { id: "owner", site: url, images: false },
    });
  };
  let calls = 0;
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async () => {
      calls++;
      return { text: '{"interpretations":[]}', model: "fixture", inputTokens: 1, outputTokens: 1 };
    },
  };
  const rich = personal(true);
  await expect(prepareWebsiteContext(rich, true, [provider], () => {})).rejects.toThrow(
    "too little",
  );
  expect(calls).toBe(0);
  const fallback = await prepareWebsiteContext(
    rich,
    false,
    [],
    () => {},
    "Make a community calendar for Jane Doe",
    true,
  );
  expect(fallback.businessName).toBeUndefined();
  expect(fallback.description).not.toContain("Jane Doe");
  for (const source of [rich, personal(false)]) {
    source.options = { contentMode: "full" };
    const full = await prepareWebsiteContext(source, false, [], () => {});
    expect(full.description).toContain(prose);
    expect(full.contentMode).toBe("full");
  }
  const short = personal(false);
  short.options = { contentMode: "full" };
  short.sourceCorpus = {
    version: 1,
    pages: [
      { id: "short", text: "A very short portfolio", sha256: digest("A very short portfolio") },
    ],
  };
  await expect(prepareWebsiteContext(short, false, [], () => {})).rejects.toThrow("too little");
  const ambiguous = personal(false);
  ambiguous.options = { contentMode: "full" };
  ambiguous.facts.ambiguous = true;
  await expect(prepareWebsiteContext(ambiguous, false, [], () => {})).rejects.toThrow("too little");
});

test("escaped invalid repair JSON stays private without changing unrelated string escapes", async () => {
  const context = await prepareWebsiteContext(
    input('<meta property="og:site_name" content="Jane Doe">'),
    false,
    [],
    () => {},
  );
  const raw = String.raw`{"code":"\nJane Doe\ta@example.test","literal":"\\u0041", BROKEN}`;
  let request = "";
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async (value) => {
      request = value.user;
      return { text: raw, model: "fixture", inputTokens: 1, outputTokens: 1 };
    },
  };
  const { websitePrivateProviders } = await import("./website-generation.js");
  const wrapped = websitePrivateProviders([provider], context.personalMap)[0];
  if (!wrapped) throw new Error("fixture provider missing");
  const answer = await wrapped.complete({
    system: "Repair",
    user: `Prior result: ${raw}`,
    schema: {},
    repair: true,
  });
  expect(request).not.toMatch(/Jane Doe|a@example\.test/);
  expect(answer.text).not.toMatch(/Jane Doe|a@example\.test/);
  expect(answer.text).toContain(String.raw`\\u0041`);
});

test("already drafted sample values receive field marks and prose labels keep their words", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const { replaceWebsitePersonalFiles } = await import("./website-generation.js");
  const sample = context.personalMap.entries.find((entry) => entry.kind === "email")?.replacement;
  if (!sample) throw new Error("fixture sample missing");
  const output = replaceWebsitePersonalFiles(
    {
      "smithable.content.yml": JSON.stringify({
        title: "Hotel: open late",
        phoneLabel: "Tel: open late",
        contact: sample,
      }),
    },
    context,
  );
  const metadata = JSON.parse(output["smithable.website.json"] ?? "{}");
  expect(metadata.sampleFields).toContainEqual({
    file: "smithable.content.yml",
    path: ["contact"],
  });
  expect(output["smithable.content.yml"]).toContain("Hotel: open late");
  expect(output["smithable.content.yml"]).toContain("Tel: open late");
});

test("auth and UX source-derived values are sanitized while only explicitly selected admins survive", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const { replaceWebsitePersonalFiles } = await import("./website-generation.js");
  const files = {
    "smithable.auth.yml":
      'admins: [a@example.test]\nroles: {admin: {description: "Call a@example.test"}}\n',
    "smithable.ux.yml": "description: a@example.test\nctaUrl: mailto:a@example.test\n",
  };
  const drafted = replaceWebsitePersonalFiles(files, context);
  expect(JSON.stringify(drafted)).not.toContain("a@example.test");
  context.authoritativeAdmin = "a@example.test";
  const selected = replaceWebsitePersonalFiles(
    { ...files, "smithable.website.json": drafted["smithable.website.json"] ?? "{}" },
    context,
  );
  expect(JSON.parse(selected["smithable.website.json"] ?? "{}").sampleFields).not.toContainEqual({
    file: "smithable.auth.yml",
    path: ["admins", 0],
  });
  const auth = new YamlEditor(selected["smithable.auth.yml"] ?? "").get([]) as {
    admins: string[];
    roles: { admin: { description: string } };
  };
  expect(auth.admins).toEqual(["a@example.test"]);
  expect(auth.roles.admin.description).not.toContain("a@example.test");
  expect(selected["smithable.ux.yml"]).not.toContain("mailto:");
});

test("non-record text in samples cannot bypass final artifact checks", async () => {
  const context = await prepareWebsiteContext(
    input('<meta property="og:site_name" content="Jane Doe">'),
    false,
    [],
    () => {},
  );
  const { replaceWebsitePersonalArtifacts } = await import("./website-generation.js");
  const dir = tempDir("website-sample-text-");
  mkdirSync(join(dir, "samples"));
  writeFileSync(join(dir, "samples", "person.md"), "# Jane Doe\n");
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).toThrow("source contact details");
  expect(readFileSync(join(dir, "samples", "person.md"), "utf8")).toBe("# Jane Doe\n");
});

test("numeric personal leaves are replaced without changing unrelated numeric values", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const { replaceWebsitePersonalFiles, websitePrivateProviders } = await import(
    "./website-generation.js"
  );
  let observed: unknown;
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async (request) => {
      observed = request;
      return {
        text: JSON.stringify({ phone: 3581812345, count: 7 }),
        model: "fixture",
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  };
  const wrapped = websitePrivateProviders([provider], context.personalMap)[0];
  if (!wrapped) throw new Error("fixture provider missing");
  const result = await wrapped.complete({
    system: "Use schema",
    user: "Return values",
    schema: { example: { phone: 3581812345, count: 7 } },
  });
  expect(JSON.stringify(observed)).not.toContain("3581812345");
  expect(JSON.parse(result.text).phone).toMatch(/^\+999/);
  expect(JSON.parse(result.text).count).toBe(7);
  const source =
    "# Numbers and comments stay YAML\ncontact:\n  phone: 3581812345 # keep this comment\n  count: 7\nphones: [3581812345, 77]\n";
  const output = replaceWebsitePersonalFiles(
    {
      "smithable.content.yml": source,
      "samples/Customer.json": '[{"phone":3581812345,"count":7}]',
    },
    context,
  );
  expect(output["smithable.content.yml"]).toContain("# Numbers and comments stay YAML");
  expect(output["smithable.content.yml"]).toContain("# keep this comment");
  expect(output["smithable.content.yml"]).not.toContain("3581812345");
  const parsed = new YamlEditor(output["smithable.content.yml"] ?? "").get([]) as {
    contact: { phone: string; count: number };
    phones: (number | string)[];
  };
  expect(parsed.contact.phone).toMatch(/^\+999/);
  expect(parsed.contact.count).toBe(7);
  expect(parsed.phones[1]).toBe(77);
  expect(JSON.parse(output["samples/Customer.json"] ?? "[]")[0].phone).toMatch(/^\+999/);
});

test("YAML without edits stays byte-identical and repeated changed-path writes are stable", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const { replaceWebsitePersonalFiles } = await import("./website-generation.js");
  const unchanged =
    '# A useful comment\napp:\n  name: Harbour\n  description: "Helpful services" # keep quote style\nmodels: {}\n';
  const before = {
    "smithable.yml": unchanged,
    "smithable.content.yml":
      '# Content stays shaped\nlabel: "Tel: opening hours"\nitems:\n  - label: First\n',
  };
  const first = replaceWebsitePersonalFiles(before, context);
  expect(first["smithable.yml"]).toBe(unchanged);
  expect(first["smithable.content.yml"]).toBe(before["smithable.content.yml"]);
  const changed = replaceWebsitePersonalFiles(
    {
      ...before,
      "smithable.content.yml":
        "# Reach a@example.test\ncontact:\n  email: a@example.test # keep the inline note\n",
    },
    context,
  );
  expect(changed["smithable.content.yml"]).toContain("contact:\n  email:");
  expect(changed["smithable.content.yml"]).toContain("# keep the inline note");
  expect(changed["smithable.content.yml"]).not.toContain("a@example.test");
  expect(replaceWebsitePersonalFiles(changed, context)["smithable.content.yml"]).toBe(
    changed["smithable.content.yml"],
  );
});

test("provider cancellation preserves actual signal and closure identities and safe abort metadata", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const { websitePrivateProviders } = await import("./website-generation.js");
  const controller = new AbortController();
  let started = 0;
  const onStart = () => {
    started++;
  };
  class Transport {
    alive = true;
  }
  const transport = new Transport();
  const request = {
    system: "Return JSON",
    user: "Use samples",
    schema: {},
    signal: controller.signal,
    onStart,
    transport,
  };
  let received: typeof request | undefined;
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async (value) => {
      received = value as typeof request;
      received.onStart();
      return await new Promise((_resolve, reject) =>
        received?.signal.addEventListener(
          "abort",
          () => {
            const error = Object.assign(
              new Error("Provider body a@example.test", { cause: "private source body" }),
              { name: "AbortError", code: "ABORT_ERR" },
            );
            reject(error);
          },
          { once: true },
        ),
      );
    },
  };
  const wrapped = websitePrivateProviders([provider], context.personalMap)[0];
  if (!wrapped) throw new Error("fixture provider missing");
  const pending = wrapped.complete(request);
  controller.abort();
  const error = await pending.catch((error) => error);
  expect(received?.signal).toBe(controller.signal);
  expect(received?.onStart).toBe(onStart);
  expect(received?.transport).toBe(transport);
  expect(started).toBe(1);
  expect(error.name).toBe("AbortError");
  expect(error.code).toBe("ABORT_ERR");
  expect(error.message).not.toContain("a@example.test");
  expect(error.cause).toBeUndefined();
});

test("sample originals use opaque provenance and whole query/hash personal metadata is omitted", async () => {
  const source = input(
    '<meta property="og:site_name" content="Harbour"><img src="/ordinary-room.png" alt="Room"><img src="/room.png?email=a%40example.test" alt="Room"><img src="/room.png#phone=3581812345" alt="Room">',
  );
  source.authorization.images = true;
  source.originals = source.images.map((image, index) => {
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, index]);
    return {
      id: image.id,
      mediaType: "image/png",
      sha256: digest(bytes),
      base64: bytes.toString("base64"),
      authorizationId: "auth",
    };
  });
  const sample = await prepareWebsiteContext(source, false, [], () => {});
  const selected = await websitePictures({
    context: sample,
    files: files(),
    ir,
    io,
    allowLibrary: false,
  });
  const originals = selected.assets.filter((asset) => asset.source.kind === "original");
  expect(originals).toHaveLength(1);
  expect(originals[0]?.source.url).toMatch(/^https:\/\/source\.invalid\//);
  expect(JSON.stringify(selected.assets)).not.toContain("business.example");
  expect(JSON.stringify(selected.assets)).not.toContain("example.test");
  source.options = { contentMode: "full" };
  const full = await prepareWebsiteContext(source, false, [], () => {});
  const retained = await websitePictures({
    context: full,
    files: files(),
    ir,
    io,
    allowLibrary: false,
  });
  expect(retained.assets.filter((asset) => asset.source.kind === "original")).toHaveLength(3);
  expect(JSON.stringify(retained.assets)).toContain("a%40example.test");
});

test("a title-only person cannot gain the business-name exception before generation", async () => {
  const html =
    '<meta property="og:site_name" content="Jane Doe"><a href="tel:+3581812345">Call</a><a href="mailto:a@example.test">Mail</a><img src="/image.jpg" alt="Room">';
  const source = parseWebsiteInput({
    version: 1,
    facts: extractSiteFacts(html, url),
    images: extractImageContexts(html, url, "p"),
    originals: [],
    sourceCorpus: {
      version: 1,
      pages: [{ id: "p", text: "Owner portfolio", sha256: digest("Owner portfolio") }],
    },
    authorization: { id: "owner", site: url, images: false },
  });
  let calls = 0;
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async () => {
      calls++;
      return { text: "{}", model: "fixture", inputTokens: 1, outputTokens: 1 };
    },
  };
  await expect(prepareWebsiteContext(source, true, [provider], () => {})).rejects.toThrow(
    "too little",
  );
  expect(calls).toBe(0);
});

test("nested YAML sequence paths are edited through their scalar leaves", async () => {
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><img src="/room.jpg" alt="Staff portrait Anna Lind">',
    ),
    false,
    [],
    () => {},
  );
  const { replaceWebsitePersonalFiles } = await import("./website-generation.js");
  const source =
    '# Records keep their shape\n- label: "Fresh"\n  phone: 3581812345 # keep the note\n  contacts:\n    - email: a@example.test\n  people:\n    - "Anna Lind": {email: a@example.test}\n';
  const result =
    replaceWebsitePersonalFiles({ "samples/Customer.yml": source }, context)[
      "samples/Customer.yml"
    ] ?? "";
  const parsed = new YamlEditor(result).get([]) as {
    phone: string;
    contacts: { email: string }[];
    people: Record<string, { email: string }>[];
  }[];
  expect(parsed[0]?.phone).toMatch(/^\+999/);
  expect(parsed[0]?.contacts[0]?.email).toMatch(/^sample-\d+(?:-preview)?@example\.com$/);
  const { replaceSitePersonalText } = await import("./site-personal.js");
  expect(Object.keys(parsed[0]?.people[0] ?? {})).toEqual([
    replaceSitePersonalText("Anna Lind", context.personalMap, { context: "key" }),
  ]);
  expect(result).not.toContain("Anna Lind");
  expect(result).toContain("# Records keep their shape");
  expect(result).toContain("# keep the note");
  expect(result).toContain('label: "Fresh"');
});

test("new picture content can populate a comment-only YAML document", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const content = { "smithable.content.yml": "# Content will be added here\n" };
  await websitePictures({ context, files: content, ir, io, allowLibrary: false });
  const editor = new YamlEditor(content["smithable.content.yml"]);
  expect(editor.get(["smithableContent"])).toBe(0.1);
  // The placeholder fills the gallery; the hero takes none (T3205).
  const home = editor.get(["pages", "home"]) as {
    hero?: { image?: unknown };
    gallery: { items: { image: { src: string } }[] };
  };
  expect(home.gallery.items[0]?.image.src).toMatch(/^images\/library\/.+\.png$/);
  expect(home.hero?.image).toBeUndefined();
  expect(content["smithable.content.yml"]).toContain("# Content will be added here");
});

const until = "2026-12-25T00:00:00Z";
const cutOffAnswer = {
  text: '{"operations": [{"op": "setText", "args": {"text": "Jane Doe',
  model: "fixture",
  inputTokens: 20,
  outputTokens: 30,
  cost: { amount: 0.5, currency: "USD" as const },
};

test.each([
  {
    failure: "a cut-off answer",
    error: () => new CutOffAnswerError(cutOffAnswer),
    calls: 2,
    counted: [50, 50],
    said: "cut off",
  },
  {
    failure: "a pause",
    error: () => new PausedError({ reason: "day", until }),
    calls: 1,
    counted: [],
    said: `paused (day) until ${until}`,
  },
])(
  "$failure is retried, counted and said the same with personal details held back",
  async ({ error, calls, counted, said }) => {
    const context = await prepareWebsiteContext(input(), false, [], () => {});
    const { websitePrivateProviders } = await import("./website-generation.js");
    const draft = async (heldBack: boolean) => {
      const complete = vi.fn<Provider["complete"]>().mockImplementation(async () => {
        throw error();
      });
      const provider: Provider = {
        name: "fixture",
        tier: "local",
        location: "local",
        price: { input: 0, output: 0 },
        complete,
      };
      const onCall = vi.fn();
      const used: number[] = [];
      const { providers } = generationBudget(
        heldBack ? websitePrivateProviders([provider], context.personalMap) : [provider],
        { onCall, onUsage: (usage) => used.push(usage.inputTokens + usage.outputTokens) },
      );
      const result = await draftProjectByOperations({ description: "A small shop", providers });
      return {
        result,
        asked: complete.mock.calls.length,
        attempts: onCall.mock.calls.length,
        used,
      };
    };
    const heldBack = await draft(true);
    expect(heldBack).toEqual(await draft(false));
    expect(heldBack).toMatchObject({ asked: calls, attempts: calls, used: counted });
    expect(heldBack.result).toMatchObject({
      kind: "failed",
      message: expect.stringContaining(said),
    });
  },
);

test("a cut-off answer and a pause pass on their numbers and time, never their text", async () => {
  const context = await prepareWebsiteContext(
    input('<meta property="og:site_name" content="Jane Doe">'),
    false,
    [],
    () => {},
  );
  const { websitePrivateProviders } = await import("./website-generation.js");
  const thrownFor = async (error: Error) => {
    const provider: Provider = {
      name: "fixture",
      tier: "local",
      location: "local",
      price: { input: 0, output: 0 },
      complete: async () => {
        throw Object.assign(error, { cause: "Jane Doe" });
      },
    };
    const wrapped = websitePrivateProviders([provider], context.personalMap)[0];
    if (!wrapped) throw new Error("fixture provider missing");
    const thrown = await wrapped
      .complete({ system: "Return JSON", user: "Use samples", schema: {} })
      .catch((error) => error);
    expect(thrown).not.toBe(error);
    expect(thrown.cause).toBeUndefined();
    expect(`${thrown.stack} ${JSON.stringify(thrown)}`).not.toContain("Jane");
    return thrown;
  };

  const cutOff = await thrownFor(new CutOffAnswerError(cutOffAnswer));
  expect(cutOff).toBeInstanceOf(CutOffAnswerError);
  expect(cutOff.completion).toEqual({ ...cutOffAnswer, text: "" });

  const paused = await thrownFor(
    new PausedError({ reason: "month", until: "25 Dec 2026 00:00 GMT (Jane Doe)" }),
  );
  expect(paused).toBeInstanceOf(PausedError);
  expect(paused.paused.reason).toBe("month");
  expect(Date.parse(paused.paused.until)).toBe(Date.parse(until));
});

test("provider error codes cannot retain detected source values", async () => {
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"Person","name":"Anna Lind"}</script>',
    ),
    false,
    [],
    () => {},
  );
  const { websitePrivateProviders } = await import("./website-generation.js");
  let code = "3581812345";
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async () => {
      throw Object.assign(new Error("private source"), { code });
    },
  };
  const wrapped = websitePrivateProviders([provider], context.personalMap)[0];
  if (!wrapped) throw new Error("fixture provider missing");
  for (const value of ["3581812345", "Anna"]) {
    code = value;
    const error = await wrapped
      .complete({ system: "Return JSON", user: "Use samples", schema: {} })
      .catch((error) => error);
    expect(error.code).toBeUndefined();
    expect(error.message).not.toContain("private source");
  }
});

test("CST comment replacement scrubs real comments without confusing scalar text", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const { replaceWebsitePersonalFiles } = await import("./website-generation.js");
  const source =
    "description: Say \"hello # a@example.test\nquote: Rock 'n roll # a@example.test\nblock: |\n  More a@example.test prose\n";
  const result =
    replaceWebsitePersonalFiles({ "smithable.content.yml": source }, context)[
      "smithable.content.yml"
    ] ?? "";
  expect(result).not.toContain("a@example.test");
  expect(result).toContain('description: Say "hello # sample-');
  expect(result).toContain("quote: Rock 'n roll # sample-");
  expect(new YamlEditor(result).get(["description"])).toBe('Say "hello');
});

test("person-shaped trading identity filters image captions and URL parts without filtering the business host", async () => {
  const source = input(
    '<meta property="og:site_name" content="Jane Doe"><img src="/ordinary.png" alt="Room"><img src="/face.png" alt="Jane Doe"><img src="/room.png?person=Jane+Doe" alt="Room"><img src="/room.png#person=Jane%20Doe" alt="Room">',
    "https://jane-doe.example/",
  );
  expect(
    source.personalMap?.entries.some(
      (entry) => entry.kind === "identity" && entry.original === "Jane Doe",
    ),
  ).toBe(true);
  source.authorization.images = true;
  source.originals = source.images.map((image, index) => {
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, index]);
    return {
      id: image.id,
      mediaType: "image/png",
      sha256: digest(bytes),
      base64: bytes.toString("base64"),
      authorizationId: "auth",
    };
  });
  const sample = await prepareWebsiteContext(source, false, [], () => {});
  const selected = await websitePictures({
    context: sample,
    files: files(),
    ir,
    io,
    allowLibrary: false,
  });
  expect(selected.assets.filter((asset) => asset.source.kind === "original")).toHaveLength(1);
  expect(JSON.stringify(selected.assets)).not.toContain("jane-doe.example");
  source.options = { contentMode: "full" };
  const full = await prepareWebsiteContext(source, false, [], () => {});
  expect(
    (
      await websitePictures({ context: full, files: files(), ir, io, allowLibrary: false })
    ).assets.filter((asset) => asset.source.kind === "original"),
  ).toHaveLength(4);
});

test("image content omits undefined optional fields without flattening YAML", async () => {
  library.pictures = [
    {
      file: "concept.png",
      bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      generated: false,
      sourceUrl: "https://library.example/concept",
      credit: { author: "Artist", licence: "CC0" },
    },
  ];
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const content = {
    "smithable.content.yml":
      '# Keep this content shaped\nsmithableContent: 0.1\npages:\n  home:\n    hero: {title: "Welcome"}\n',
  };
  await expect(websitePictures({ context, files: content, ir, io })).resolves.toBeDefined();
  const editor = new YamlEditor(content["smithable.content.yml"]);
  expect(editor.get(["pages", "home", "hero", "image", "src"])).toMatch(/^images\//);
  expect(content["smithable.content.yml"]).toContain("# Keep this content shaped");
  expect(content["smithable.content.yml"]).toContain("pages:\n  home:");
});

test("standalone prose uses the same visible-name context before the final check", async () => {
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"Person","name":"Anna Lind"}</script>',
    ),
    false,
    [],
    () => {},
  );
  const { replaceWebsitePersonalFiles, replaceWebsitePersonalArtifacts } = await import(
    "./website-generation.js"
  );
  const files = replaceWebsitePersonalFiles(
    { "samples/note.md": "Ask Anna for details.\n" },
    context,
  );
  expect(files["samples/note.md"]).not.toContain("Anna");
  const dir = tempDir("website-prose-context-");
  mkdirSync(join(dir, "samples"));
  writeFileSync(join(dir, "samples/note.md"), files["samples/note.md"] ?? "");
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).not.toThrow();
});

test("final JS, TS, JSX and JSON inspect data literals without rewriting identifiers or keys", async () => {
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">[{"@type":"Person","name":"Anna Lind"},{"@type":"Person","name":"Mark Brown"}]</script>',
    ),
    false,
    [],
    () => {},
  );
  const { replaceWebsitePersonalArtifacts } = await import("./website-generation.js");
  const check = (file: string, source: string) => {
    const dir = tempDir();
    writeFileSync(join(dir, file), source);
    replaceWebsitePersonalArtifacts(dir, context);
    return readFileSync(join(dir, file), "utf8");
  };
  for (const [file, source] of [
    ["ok.ts", 'const Anna = 1; const data = {"Anna": 2}; export {Anna, data};'],
    ["ok.tsx", 'const Anna = () => <div/>; export const page = <Anna title="Fresh"/>;'],
    ["ok.json", '{"Anna": 1, "value": "Fresh"}'],
    ["computed.ts", 'const Anna = 1; const data = {["Anna"]: 1}; data["Anna"];'],
    ["tsconfig.json", '{// compiler config\n"compilerOptions": {"strict": true,},}'],
    ["sentinels.ts", String.raw`const a = "\uD800"; const b = "\uFFFD";`],
  ])
    expect(check(String(file), String(source))).toBe(source);
  for (const [file, source] of [
    ["bad.ts", 'export const value = "anna";'],
    ["bad.js", 'const value = "\\u0041nna";'],
    ["bad.js", 'const value = "\\x41nna";'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this fixture is generated JavaScript source.
    ["bad.ts", "const value = `Anna ${1}`;"],
    ["bad.tsx", "const page = <div>Anna</div>;"],
    ["bad.tsx", 'const page = <div title="Anna"/>;'],
    ["bad.tsx", 'const page = <Person givenName="MARK"/>;'],
    ["bad.ts", 'const person = {givenName: "MARK"};'],
    ["template.ts", "const person = {fullName: `MARK`};"],
    ["expression.tsx", 'const page = <Card fullName={"MARK"}/>;'],
    ["comment.ts", "// Ask anna\nexport const okay = true;"],
    ["action.ts", String.raw`const href = "\x74\x65\x6c:\x2b9991234";`],
    ["bad.json", '{"value": "anna"}'],
    ["bad.json", '{"givenName": "MARK"}'],
    ["tsconfig.private.json", '// Maintainer anna\n{"compilerOptions": {}}'],
    ["jsconfig.private.json", '{"compilerOptions": {/* anna */"strict": true}}'],
  ])
    expect(() => check(String(file), String(source))).toThrow(
      "Generated website code still contains source contact details",
    );
  expect(() => check("broken.ts", 'const privateAnna = "Anna')).toThrow(
    /^Generated website code could not be checked\.$/,
  );
  expect(() => check("data.json", '{// comment\n"value": true,}')).toThrow(
    /^Generated website data could not be checked\.$/,
  );
  expect(() => check("broken.json", '{"secretAnna":')).toThrow(
    /^Generated website data could not be checked\.$/,
  );
});

test("provider answer values use text/name contexts while request code and answer keys remain structural", async () => {
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">[{"@type":"Person","name":"Anna Lind"},{"@type":"Person","name":"Mark Brown"}]</script>',
    ),
    false,
    [],
    () => {},
  );
  const { websitePrivateProviders } = await import("./website-generation.js");
  let received = "";
  let answer = JSON.stringify({
    Anna: "anna",
    person: { givenName: "MARK", fullname: "MARK" },
    code: "const Anna = 1",
  });
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async (request) => {
      received = request.user;
      return { text: answer, model: "fixture", inputTokens: 1, outputTokens: 1 };
    },
  };
  const wrapped = websitePrivateProviders([provider], context.personalMap)[0];
  if (!wrapped) throw new Error("Missing fixture provider");
  const result = await wrapped.complete({
    system: "Return JSON",
    user: "const Anna = 1",
    schema: {},
  });
  expect(received).toBe("const Anna = 1");
  const parsed = JSON.parse(result.text);
  expect(Object.keys(parsed)).toContain("Anna");
  expect(parsed.Anna).not.toMatch(/anna/i);
  expect(parsed.person.givenName).not.toMatch(/mark/i);
  expect(parsed.person.fullname).not.toMatch(/mark/i);
  expect(parsed.code).not.toContain("Anna");
  answer = "Ask anna for details.";
  expect(
    (await wrapped.complete({ system: "Return prose", user: "Safe", schema: {} })).text,
  ).not.toMatch(/anna/i);
});

test("YAML comments, defaults, option lists and array values use text while concrete references stay structural", async () => {
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"Person","name":"Anna Lind"}</script>',
    ),
    false,
    [],
    () => {},
  );
  const { replaceWebsitePersonalFiles } = await import("./website-generation.js");
  const source =
    "# Ask anna\nmodels:\n  Anna:\n    fields:\n      owner: Anna\n      title:\n        type: string\n        default: anna\n        options: [Anna, Fresh]\n    unique: [[Anna, title]]\nnavigation: [Anna]\n";
  const result = replaceWebsitePersonalFiles(
    {
      "smithable.yml": source,
      "samples/rows.yml": "- label: Anna\n  values: [anna, Fresh]\n  count: 1177\n",
    },
    context,
  );
  const spec = new YamlEditor(String(result["smithable.yml"]));
  expect(spec.get(["models", "Anna", "fields", "owner"])).toBe("Anna");
  expect(spec.get(["navigation", "0"])).toBe("Anna");
  expect(spec.get(["models", "Anna", "unique", "0", "0"])).toBe("Anna");
  expect(spec.get(["models", "Anna", "fields", "title", "default"])).not.toBe("anna");
  expect(spec.get(["models", "Anna", "fields", "title", "options", "0"])).not.toBe("Anna");
  expect(result["smithable.yml"]).not.toContain("# Ask anna");
  const rows = new YamlEditor(String(result["samples/rows.yml"]));
  expect(rows.get(["0", "label"])).not.toBe("Anna");
  expect(rows.get(["0", "values", "0"])).not.toBe("anna");
  expect(rows.get(["0", "count"])).toBe(1177);
});

test("UX reference arrays are schema-anchored rather than matching page ids or nested text", async () => {
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"Person","name":"Anna Lind"}</script>',
    ),
    false,
    [],
    () => {},
  );
  const { replaceWebsitePersonalFiles } = await import("./website-generation.js");
  const source =
    "pages:\n  status:\n    intro: [Anna]\n    table:\n      columns: [Anna]\n    form:\n      sections:\n        - name: contacts\n          fields: [Anna]\n  orders:\n    record:\n      detail: [Anna]\n    detail:\n      notes: [Anna]\n";
  const result = replaceWebsitePersonalFiles({ "smithable.ux.yml": source }, context);
  const value = new YamlEditor(String(result["smithable.ux.yml"]));
  expect(value.get(["pages", "status", "intro", "0"])).not.toBe("Anna");
  expect(value.get(["pages", "orders", "detail", "notes", "0"])).not.toBe("Anna");
  expect(value.get(["pages", "status", "table", "columns", "0"])).toBe("Anna");
  expect(value.get(["pages", "status", "form", "sections", "0", "fields", "0"])).toBe("Anna");
  expect(value.get(["pages", "orders", "record", "detail", "0"])).toBe("Anna");
});

test("a migration snapshot's built-in index names are names, not people (T2561)", async () => {
  // The sign-in tables' index names are fixed literals (table_column_idx); a source person whose
  // name is one of their words must not stop the build. A contact value there still does.
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"Person","name":"Verification Holt"}</script>',
    ),
    false,
    [],
    () => {},
  );
  expect(context.personalMap.entries.some((e) => e.original === "Verification Holt")).toBe(true);
  const { replaceWebsitePersonalArtifacts } = await import("./website-generation.js");
  const dir = tempDir("website-snapshot-");
  mkdirSync(join(dir, "drizzle/meta"), { recursive: true });
  const snapshot = (index: string) =>
    `${JSON.stringify({ tables: { verification: { indexes: { [index]: { name: index } } } } })}\n`;
  writeFileSync(
    join(dir, "drizzle/meta/0000_snapshot.json"),
    snapshot("verification_identifier_idx"),
  );
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).not.toThrow();
  // Each detail alone in a value under a neutral key still stops it.
  for (const value of ["a@example.test", "Verification Holt", "Holt", "holt", "+3581812345"]) {
    writeFileSync(
      join(dir, "drizzle/meta/0000_snapshot.json"),
      `${JSON.stringify({ tables: { t: { comment: value } } })}\n`,
    );
    expect(() => replaceWebsitePersonalArtifacts(dir, context), value).toThrow(
      "source contact details",
    );
  }
  // A column named for the word is code; the same word under name inside its default is text.
  const column = (extra: object) =>
    `${JSON.stringify({ tables: { holt: { name: "holt", columns: { holt: { name: "holt", type: "text", ...extra } } } } })}\n`;
  writeFileSync(join(dir, "drizzle/meta/0000_snapshot.json"), column({}));
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).not.toThrow();
  writeFileSync(
    join(dir, "drizzle/meta/0000_snapshot.json"),
    column({ default: { name: "holt" } }),
  );
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).toThrow("source contact details");
  // Names by the kind of object: a check's name is code, its expression text; an index has no
  // tableTo, so the word there is text.
  const under = (kind: string, fields: object) =>
    `${JSON.stringify({ tables: { t: { [kind]: { x: fields } } } })}\n`;
  writeFileSync(
    join(dir, "drizzle/meta/0000_snapshot.json"),
    under("checkConstraints", { name: "holt" }),
  );
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).not.toThrow();
  for (const [kind, fields] of [
    ["checkConstraints", { value: "holt" }],
    ["indexes", { tableTo: "holt" }],
  ] as const) {
    writeFileSync(join(dir, "drizzle/meta/0000_snapshot.json"), under(kind, fields));
    expect(() => replaceWebsitePersonalArtifacts(dir, context), kind).toThrow(
      "source contact details",
    );
  }
  // Only Drizzle's own snapshots hold identifiers: another JSON file under drizzle/ is text.
  rmSync(join(dir, "drizzle/meta/0000_snapshot.json"));
  writeFileSync(join(dir, "drizzle/notes.json"), `${JSON.stringify({ name: "holt" })}\n`);
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).toThrow("source contact details");
});

test("an engine template written as it is holds no source person (T2561)", async () => {
  // server.mjs is the kit's own fixed text: a source person whose name is one of its words
  // (here a header's) must not stop the build. The same name in an app's own file still does.
  const { kitSources } = await import("@smithable/adapter-tanstack");
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"Person","name":"Webp Content"}</script>',
    ),
    false,
    [],
    () => {},
  );
  expect(context.personalMap.entries.some((e) => e.original === "Webp Content")).toBe(true);
  const { replaceWebsitePersonalArtifacts } = await import("./website-generation.js");
  const dir = tempDir("website-template-");
  const server = kitSources["server.mjs"] as string;
  writeFileSync(join(dir, "server.mjs"), server);
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).not.toThrow();
  // An edited kit file is read whole again, its header too: it stops the build.
  writeFileSync(join(dir, "server.mjs"), `${server}const owner = "nobody";\n`);
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).toThrow("source contact details");
  // An app's own file stops on the name alone, and passes without it.
  writeFileSync(join(dir, "server.mjs"), server);
  writeFileSync(join(dir, "owner.mjs"), 'export const owner = "nobody";\n');
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).not.toThrow();
  writeFileSync(join(dir, "owner.mjs"), 'export const owner = "Webp Content";\n');
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).toThrow("source contact details");
});

test("a starter in src/custom/ written as Smithable wrote it holds no source person (T2561)", async () => {
  // The hooks stub's example (an Order, sales@example.com) is the engine's fixed text, the same
  // in every app; once edited it is the project's own and is read whole.
  const { starterSources } = await import("@smithable/adapter-tanstack");
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"Person","name":"Order Sales","email":"sales@example.com"}</script>',
    ),
    false,
    [],
    () => {},
  );
  const { replaceWebsitePersonalArtifacts } = await import("./website-generation.js");
  const dir = tempDir("website-starter-");
  mkdirSync(join(dir, "src/custom"), { recursive: true });
  const stub = starterSources()["src/custom/hooks.ts"] as string;
  writeFileSync(join(dir, "src/custom/hooks.ts"), stub);
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).not.toThrow();
  writeFileSync(join(dir, "src/custom/hooks.ts"), `${stub}// edited\n`);
  expect(() => replaceWebsitePersonalArtifacts(dir, context)).toThrow("source contact details");
});

test("a missed trade picture is reported, and a second landing can still show its media block", async () => {
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const content = files();
  const messages: string[] = [];
  const pages = {
    pages: [
      ir.pages[0],
      {
        id: "work",
        pattern: { kind: "landing", sections: [{ kind: "mediaText", name: "story" }] },
      },
    ],
  } as SpecIR;
  await websitePictures({
    context,
    files: content,
    ir: pages,
    io: { ...io, out: (text) => messages.push(text) },
  });
  expect(messages.join("")).toContain("no usable hero picture");
  const editor = new YamlEditor(content["smithable.content.yml"] ?? "");
  expect(editor.get(["pages", "work", "story", "image", "src"])).toMatch(/^images\/library\//);
});

test("observed trades choose a subject and ties leave it open", async () => {
  const { tradeSubject } = await import("./website-pictures.js");
  const context = await prepareWebsiteContext(input(), false, [], () => {});
  const fact = (value: string) => ({
    value,
    kind: "service" as const,
    basis: "observed" as const,
    evidence: { page: "p1", element: "h2", text: value },
  });
  context.input.facts.fields = [fact("Plumbing")];
  expect(tradeSubject(context)).toContain("plumber");
  context.input.facts.fields.push(fact("Carpentry"));
  expect(tradeSubject(context)).toBeUndefined();
});

test("navigation can identify an offering without a service list, while Home cannot pick an interior", async () => {
  const site = input(
    '<meta property="og:site_name" content="First Light"><nav><a href="/">Home</a><a href="/beans">Coffee</a></nav>',
  );
  const context = await prepareWebsiteContext(site, false, [], () => {});
  expect(context.heroSubject).toBe("Coffee");
  const entries = ["home", "coffee"].map((tag) => ({
    id: tag,
    kind: "hero",
    alt: tag,
    url: `https://pictures.example/${tag}`,
    tags: [tag],
  }));
  expect(
    pickPictures(entries, { description: "home", heroSubject: context.heroSubject }).hero?.id,
  ).toBe("coffee");
  expect(
    (
      await prepareWebsiteContext(
        { ...site, options: { contentMode: "full" } },
        false,
        [],
        () => {},
      )
    ).heroSubject,
  ).toBeUndefined();
});

test("an explicit offering takes precedence over incidental navigation", async () => {
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="First Light"><nav><a href="/blog">Garden</a></nav><section><h2>Services</h2><h3>Bicycle repair</h3></section>',
    ),
    false,
    [],
    () => {},
  );
  expect(context.heroSubject).toBe("Bicycle repair");
  const { tradeSubject } = await import("./website-pictures.js");
  expect(tradeSubject(context)).toBe("Bicycle repair");
});

test("a drafted app's own names are checked before the paid steps; text, content and the app's name are left to later (T3679)", async () => {
  const { draftedIdentityProblem, replaceWebsitePersonalFiles } = await import(
    "./website-generation.js"
  );
  const context = await prepareWebsiteContext(
    input(
      '<meta property="og:site_name" content="Jane Doe"><script type="application/ld+json">[{"@type":"Person","name":"Torvald Lindgren"}]</script>',
    ),
    false,
    [],
    () => {},
  );
  const drafted = (model: string, more: { description?: string; content?: string } = {}) =>
    replaceWebsitePersonalFiles(
      {
        "smithable.yml": `smithable: 0.1
app: { name: Jane Doe, description: ${more.description ?? "A shop."} }
models:
  ${model}:
    fields: { name: string!, note: string }
pages:
  services: { crud: ${model} }
`,
        "smithable.auth.yml":
          "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nadmins: [a@example.test]\n",
        ...(more.content ? { "smithable.content.yml": more.content } : {}),
      },
      context,
    );
  const said = draftedIdentityProblem(drafted("Torvald"), context);
  expect(said).toMatch(/^The drafted app names a kind of record/);
  // Nothing of the source is in what is said.
  expect(said).not.toMatch(/Torvald|Lindgren|Jane|example\.test/i);
  // What the steps after the draft add (a label for the record in the content, example records)
  // hides none of it: the build's last check stops the whole app too.
  const whole = tempDir("website-draft-whole-");
  mkdirSync(join(whole, "public"));
  const later = {
    ...drafted("Torvald"),
    "smithable.content.yml":
      "smithableContent: 0.1\nmodels: { Torvald: { label: Booking, pluralLabel: Bookings } }\n",
    "samples/Torvald.json": JSON.stringify([{ name: "Frame order" }]),
  };
  for (const [file, text] of Object.entries(later)) {
    mkdirSync(dirname(join(whole, file)), { recursive: true });
    writeFileSync(join(whole, file), text);
  }
  const { loadSpec } = await import("./validate.js");
  const { generateApp } = await import("@smithable/adapter-tanstack");
  const loaded = loadSpec(whole, io);
  if (!loaded.ir || !loaded.auth || !loaded.content) throw new Error("fixture spec invalid");
  const written: string[] = [];
  for (const file of generateApp(loaded.ir, {
    smithableVersion: VERSION,
    kitRevision: templateKitRevision,
    auth: loaded.auth,
    cardFiles: cardFiles(whole, loaded.content),
    content: loaded.content,
    ...(loaded.samples ? { samples: loaded.samples } : {}),
  })) {
    mkdirSync(dirname(join(whole, file.path)), { recursive: true });
    writeFileSync(join(whole, file.path), file.content);
    written.push(file.content);
  }
  // The label is in the app, and the model's own name is still in its code.
  expect(written.some((text) => text.includes("Bookings"))).toBe(true);
  const { replaceWebsitePersonalArtifacts } = await import("./website-generation.js");
  expect(() => replaceWebsitePersonalArtifacts(whole, context, true)).toThrow(
    "source contact details",
  );
  // The same app under an ordinary name goes on; so does the person's name in its visible text,
  // which the draft's own pass replaced, its typed name, and its administrator's address, which a
  // later step sets.
  expect(draftedIdentityProblem(drafted("Service"), context)).toBeUndefined();
  expect(
    draftedIdentityProblem(drafted("Service", { description: "Ask Torvald for help." }), context),
  ).toBeUndefined();
  // Content is rewritten after (copy repair, pictures): the build's last check reads it.
  expect(
    draftedIdentityProblem(
      drafted("Service", { content: "smithableContent: 0.1\napp: { tagline: Torvald }\n" }),
      context,
    ),
  ).toBeUndefined();
  // A draft that does not load, and a full import, are the other checks' to say.
  expect(draftedIdentityProblem({ "smithable.yml": "smithable: 0.1\nmodels: [" }, context)).toBe(
    undefined,
  );
  expect(
    draftedIdentityProblem(drafted("Torvald"), { ...context, contentMode: "full" }),
  ).toBeUndefined();
});

test.each([
  ["an answer", undefined],
  ["a cut-off answer", new CutOffAnswerError(cutOffAnswer)],
  ["a failed run", new FailedAnswerError("Jane Doe", "Jane Doe", cutOffAnswer, true)],
  ["a refusal", new DeclinedAnswerError(cutOffAnswer)],
])("%s to a website's own calls is in the receipt, without its text", async (_, error) => {
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    complete: async () => {
      if (error) throw error;
      return { ...cutOffAnswer, text: "{}" };
    },
  };
  const { websitePrivateProviders } = await import("./website-generation.js");
  const receipt: Usage[] = [];
  const { personalMap } = await prepareWebsiteContext(input(), false, [], () => {});
  const { providers } = generationBudget(websitePrivateProviders([provider], personalMap), {
    onUsage: (used) => receipt.push(used),
  });
  const used = { model: "fixture", inputTokens: 20, outputTokens: 30, cost: 0.5, currency: "USD" };

  const context: Usage[] = [];
  await prepareWebsiteContext(input(), true, providers, () => {}, "", false, [], context);
  expect(context).toMatchObject([used]);
  expect(receipt).toEqual(context);

  const copied = "These ten very familiar words are copied from our website.";
  const copy: Usage[] = [];
  await repairWebsiteCopy(
    { "smithable.content.yml": JSON.stringify({ pages: { home: { body: copied } } }) },
    { version: 1, pages: [{ id: "p1", text: copied, sha256: digest(copied) }] },
    "Facts",
    providers,
    () => {},
    copy,
  );
  expect(copy).toMatchObject([used]);
  expect(receipt).toEqual([...context, ...copy]);
  if (!error) return;
  const thrown = await providers[0]
    ?.complete({ system: "", user: "", schema: {} })
    .catch((said) => said);
  expect(thrown).toBeInstanceOf(error.constructor);
  expect(`${thrown.stack} ${JSON.stringify(thrown)}`).not.toContain("Jane");
});
