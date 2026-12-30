import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { applyOperations, YamlEditor } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { readDraft, writeDraft } from "./content-draft.js";
import { generationReceipt, startGeneration } from "./generation-job.js";
import { buildDraft, create } from "./new.js";
import { replaceProject, sync } from "./replace.js";
import { extractSiteFacts, sampleSiteFocus } from "./site-facts.js";
import { readSite } from "./site-fetch.js";
import { projectSitePersonal } from "./site-personal.js";
import { STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";
import { assetReview } from "./website-assets.js";
import { digest, installWebsiteInputCommand, parseWebsiteInput } from "./website-input.js";

const state = vi.hoisted(() => ({
  descriptions: [] as string[],
  sampleRequests: [] as string[],
  /** The starter the model answers. */
  picks: "barbers",
  artifact: "",
  personalEmail: "",
  draftLanguage: undefined as string | undefined,
  copiedText: "",
  privacyOnly: false,
  exposeDuringPlacement: false,
  codeContact: "",
  checkFailure: "",
  /** The titles of a features section the draft adds to the front page. */
  tells: [] as string[],
  seedStatus: 0,
  /** What the model answers for the example records; a throw is a call that failed. */
  sampleAnswer: undefined as (() => string) | undefined,
}));
vi.mock("@smithable/ai", async (original) => ({
  ...(await original<object>()),
  draftSamples: async (options: Parameters<typeof import("@smithable/ai").draftSamples>[0]) => {
    state.sampleRequests.push(JSON.stringify(options));
    const answer = state.sampleAnswer;
    if (!answer) return { samples: {}, usage: [] };
    const complete = async () => ({ text: answer(), model: "f", inputTokens: 1, outputTokens: 1 });
    const price = { input: 0, output: 0 };
    return (await original<typeof import("@smithable/ai")>()).draftSamples({
      ...options,
      providers: [{ name: "f", tier: "local", location: "local", price, complete }],
    });
  },
  clarifyProject: async (options: { description: string }) => {
    state.descriptions.push(options.description);
    return { starter: state.picks, questions: [], usage: [] };
  },
  draftProject: async (options: {
    description: string;
    starter: Record<string, string>;
    language?: string;
  }) => {
    state.descriptions.push(options.description);
    state.draftLanguage = options.language;
    if (state.privacyOnly)
      return {
        kind: "draft",
        files: {
          "smithable.yml":
            "smithable: 0.1\napp: { name: Shop }\npages:\n  privacy: { route: /privacy, legal: privacy }\n",
        },
        usage: [],
      };
    const files = { ...options.starter };
    const content = new YamlEditor(files["smithable.content.yml"] ?? "");
    content.set(
      ["pages", "home", "hero", "subtitle"],
      state.copiedText || "These ten very familiar words are copied from our website.",
    );
    if (state.tells.length) {
      const spec = new YamlEditor(files["smithable.yml"] ?? "");
      spec.add(["pages", "home", "landing"], "features", null);
      files["smithable.yml"] = spec.text;
      content.add(["pages", "home"], "features", {
        items: state.tells.map((title) => ({ title, text: "Every week." })),
      });
    }
    files["smithable.content.yml"] = content.text;
    if (state.personalEmail) {
      const spec = new YamlEditor(files["smithable.yml"] ?? "");
      const description = `Contact ${state.personalEmail}. These ten very familiar words are copied from our website.`;
      spec.set(["app", "name"], `Harbour ${state.personalEmail}`);
      if (spec.has(["app", "description"])) spec.set(["app", "description"], description);
      else spec.add(["app"], "description", description);
      files["smithable.yml"] = spec.text;
      const auth = new YamlEditor(files["smithable.auth.yml"] ?? "");
      auth.set(["roles", "admin", "description"], `Contact ${state.personalEmail}.`);
      files["smithable.auth.yml"] = auth.text;
    }
    return { kind: "draft", files, assumptions: [], usage: [] };
  },
}));
vi.mock("./ask.js", async (original) => ({
  ...(await original<object>()),
  providersFor: () => [],
}));
vi.mock("./website-generation.js", async (original) => {
  const real = await original<typeof import("./website-generation.js")>();
  return {
    ...real,
    replaceWebsitePersonalArtifacts(
      ...args: Parameters<typeof real.replaceWebsitePersonalArtifacts>
    ) {
      if (state.checkFailure) throw new Error(state.checkFailure);
      return real.replaceWebsitePersonalArtifacts(...args);
    },
    async websitePictures(options: Parameters<typeof real.websitePictures>[0]) {
      const placed = await real.websitePictures(options);
      if (state.exposeDuringPlacement) {
        const result = applyOperations(
          {
            spec: options.files["smithable.yml"] ?? "",
            auth: options.files["smithable.auth.yml"],
          },
          [{ op: "setPublic", args: { read: ["Appointment"] } }],
        );
        if (!result.ok || !result.files.auth) throw new Error("Could not prepare the test draft");
        options.files["smithable.auth.yml"] = result.files.auth;
      }
      return placed;
    },
  };
});
// The generator fixture writes no packages into the scratch app. Supply only its seed command.
vi.mock("./io.js", async (original) => {
  const real = await original<typeof import("./io.js")>();
  return {
    ...real,
    exec(...options: Parameters<typeof real.exec>) {
      const [command, args, dir] = options;
      if (command !== "pnpm" || args.join(" ") !== "exec tsx src/db/seed.ts")
        return real.exec(...options);
      if (state.seedStatus === 0)
        writeFileSync(
          join(dir, "seeded.fixture.json"),
          JSON.stringify([{ name: "Synthetic sample" }]),
        );
      return state.seedStatus;
    },
  };
});
vi.mock("./generate.js", async (original) => ({
  ...(await original<object>()),
  generate: async (dir: string) => {
    expect(existsSync(state.artifact)).toBe(false);
    const { loadSpec } = await import("./validate.js");
    const messages: string[] = [];
    const loaded = loadSpec(dir, { out: () => {}, err: (message) => messages.push(message) });
    expect(loaded.ir, messages.join("\n")).toBeDefined();
    expect(loaded.auth, messages.join("\n")).toBeDefined();
    writeFileSync(join(dir, "package.json"), '{"name":"fixture"}');
    if (state.codeContact) {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/contact.ts"), `export const mail = "${state.codeContact}";\n`);
    }
    return 0;
  },
}));
const quiet = { out: () => {}, err: () => {} };
test("real multi-page extraction feeds only facts into the existing create pipeline, with final copy and asset checks", async () => {
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(
      request.url === "/robots.txt"
        ? "User-agent: *\nAllow: /"
        : request.url === "/about"
          ? '<h1>Harbour</h1><a href="mailto:hello@example.test">Email</a>'
          : '<meta property="og:site_name" content="Harbour"><h1>Harbour</h1><a href="tel:+3581812345">Call</a><a href="/about">About</a><p>These ten very familiar words are copied from our website.</p>',
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("fixture server");
    const site = await readSite(`http://127.0.0.1:${address.port}/`, {
      refuse: () => false,
      ports: [address.port],
    });
    expect(site.bundle.pages).toHaveLength(2);
    // Test transport hooks never enter the artifact: normalize only the fixture origin to the public contract.
    const value = JSON.parse(
      JSON.stringify({
        version: 1,
        facts: site.reading.facts,
        images: site.reading.images,
        sourceCorpus: site.reading.sourceCorpus,
        originals: [],
        authorization: { id: "auth", site: `http://127.0.0.1:${address.port}/`, images: false },
      }).replaceAll(`http://127.0.0.1:${address.port}`, "https://business.example"),
    );
    const dir = join(tempDir("website-build-"), "app"),
      raw = JSON.stringify(value),
      sha256 = digest(raw);
    mkdirSync(dir);
    expect(await installWebsiteInputCommand(dir, "job", sha256, quiet, Readable.from([raw]))).toBe(
      0,
    );
    state.artifact = join(
      dirname(dir),
      ".smithable-site-inputs",
      digest(dir),
      "job",
      `${sha256}.json`,
    );
    writeFileSync(join(dir, "smithable.yml"), "placeholder");
    vi.stubEnv("SMITHABLE_DRAFT", "files");
    vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
    expect(STARTERS.barbers).toBeDefined();
    // Records that repeat the site's contact details, which the app must not keep.
    state.sampleAnswer = () =>
      JSON.stringify({
        Service: [{ name: "Cut", summary: "Call +3581812345 or hello@example.test.", minutes: 10 }],
      });
    const make: typeof replaceProject = async (target, _io, _replacement, _progress, control) => {
      expect(control?.websiteInput).toBeDefined();
      const incoming = `${target}.test-incoming`;
      const result = await create(incoming, quiet, "barbers", {
        websiteInput: control?.websiteInput,
        yes: true,
        unattended: true,
        admin: "owner@example.test",
        installed: true,
        onWebsite: control?.websiteSummary,
      });
      if (result !== 0) return result;
      if (!control) throw new Error("Expected generation control");
      return control.arrive(async (paths) => {
        for (const path of sync(incoming, target)) paths.add(path);
        return 0;
      });
    };
    startGeneration(
      dir,
      "job",
      { website: { input: { version: 1, sha256 } } },
      true,
      quiet,
      false,
      undefined,
      make,
    );
    // Until the build ends: a second of waiting was too little on a busy machine (T3382). Under the
    // test's own 30 s, so a build that never ends leaves no loop running beside the next tests.
    const end = Date.now() + 25_000;
    while (generationReceipt(dir, "job")?.status === "running" && Date.now() < end)
      await new Promise((done) => setTimeout(done, 10));
    const receipt = generationReceipt(dir, "job");
    expect(receipt?.status).toBe("ready");
    expect(receipt?.checkpoint).toMatch(/^[a-f0-9]{40}$/);
    expect(receipt?.website?.inputDigest).toBe(sha256);
    expect(receipt?.website?.assetManifestDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(state.descriptions.length).toBeGreaterThan(0);
    for (const description of state.descriptions)
      expect(description).not.toContain("These ten very familiar words");
    expect(readFileSync(join(dir, "smithable.content.yml"), "utf8")).not.toContain(
      "These ten very familiar words",
    );
    // Sample records come from a site too (T2340), drafted from its description and the spec
    // alone, and checked for its people as the rest is.
    expect(state.sampleRequests).toHaveLength(1);
    for (const request of state.sampleRequests) {
      expect(request).not.toContain("These ten very familiar words");
      expect(request).not.toContain("hello@example.test");
      expect(request).not.toContain("3581812345");
    }
    expect(readdirSync(join(dir, "samples"))).toEqual(["Service.yml"]);
    expect(JSON.parse(readFileSync(join(dir, "seeded.fixture.json"), "utf8"))).toEqual([
      { name: "Synthetic sample" },
    ]);
    for (const file of readdirSync(join(dir, "samples")).filter((name) => name.endsWith(".yml"))) {
      const text = readFileSync(join(dir, "samples", file), "utf8");
      expect(text).not.toContain("hello@example.test");
      expect(text).not.toContain("3581812345");
    }
    expect(assetReview(dir).diagnostics).toEqual([]);
    expect(existsSync(join(dir, "smithable.assets.json"))).toBe(true);
  } finally {
    state.sampleAnswer = undefined;
    vi.unstubAllEnvs();
    await new Promise<void>((done) => server.close(() => done()));
  }
  // Last resort (2026-11-08): it runs the real create pipeline once, which takes about 0.9 s
  // alone, 0.7 s of it the test runner loading the modules create reaches, and over 5 s under a
  // gate's load. What it proves is that pipeline end to end; lightening it is open (A's backlog).
});

test("a failed sample seed still creates the app and reports the failure", async () => {
  const { build } = await import("./new-build.js");
  const dir = tempDir("website-seed-failure-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Fixture }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  const errors: string[] = [];
  state.seedStatus = 1;
  try {
    expect(
      await build(
        dir,
        { ...quiet, err: (message) => errors.push(message) },
        {
          shown: dir,
          dropMissing: false,
          sampleData: true,
        },
      ),
    ).toBe(0);
    expect(existsSync(join(dir, ".git"))).toBe(true);
    expect(existsSync(join(dir, "seeded.fixture.json"))).toBe(false);
    expect(errors).toContain("Could not add sample data; the app works without it.\n");
  } finally {
    state.seedStatus = 0;
  }
});

test("resumed owner-description fallback ignores ambiguous identity and originals but still checks source copy", async () => {
  const { extractSiteFacts } = await import("./site-facts.js");
  const { extractImageContexts } = await import("./image-context.js");
  const { parseWebsiteInput } = await import("./website-input.js");
  const url = "https://business.example/",
    html =
      '<meta property="og:site_name" content="Ambiguous source identity"><img src="/room.jpg" alt="Source room">',
    source = "These ten very familiar words are copied from our website.",
    bytes = Buffer.from([255, 216, 255, 0]);
  const facts = extractSiteFacts(html, url);
  facts.ambiguous = true;
  const images = extractImageContexts(html, url, "p1");
  const input = parseWebsiteInput({
    version: 1,
    facts,
    images,
    sourceCorpus: { version: 1, pages: [{ id: "p1", text: source, sha256: digest(source) }] },
    originals: [
      {
        id: images[0]?.id,
        mediaType: "image/jpeg",
        base64: bytes.toString("base64"),
        sha256: digest(bytes),
        authorizationId: "auth",
      },
    ],
    authorization: { id: "auth", site: url, images: true },
  });
  state.descriptions = [];
  state.artifact = "/this-fixture-does-not-exist";
  const dir = join(tempDir("website-owner-fallback-"), "app");
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  try {
    expect(
      await create(dir, quiet, "barbers", {
        websiteInput: input,
        websiteOwnerDescription: true,
        instructions: "An events calendar for our community",
        yes: true,
        unattended: true,
        admin: "owner@example.test",
        pictureData: false,
      }),
    ).toBe(0);
    expect(
      state.descriptions.every(
        (description) => description === "An events calendar for our community",
      ),
    ).toBe(true);
    expect(readFileSync(join(dir, "smithable.content.yml"), "utf8")).not.toContain(source);
    expect(existsSync(join(dir, "public/images/originals"))).toBe(false);
    expect(existsSync(join(dir, "smithable.assets.json"))).toBe(true);
    expect(assetReview(dir).diagnostics).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
  }
});

/** A site called Harbour, with a person Anna Berglund and one long sentence. */
function namedSite(source: string, business = "Harbour", more = "") {
  const html =
    `<meta property="og:site_name" content="${business}">${more}` +
    '<script type="application/ld+json">{"@type":"Person","name":"Anna Berglund"}</script><h1>Harbour</h1><a href="tel:+3581812345">Call</a><a href="/haircuts">Haircuts</a><a href="/about">About</a>';
  const url = "https://business.example/";
  const facts = extractSiteFacts(html, url);
  const sourceCorpus = {
    version: 1 as const,
    pages: [{ id: "p1", text: source, sha256: digest(source) }],
  };
  const { personalMap } = projectSitePersonal({
    facts,
    images: [],
    sourceCorpus,
    pages: [{ id: "p1", url, html }],
  });
  return parseWebsiteInput({
    version: 1,
    facts,
    images: [],
    sourceCorpus,
    personalMap,
    originals: [],
    authorization: { id: "auth", site: url, images: false },
  });
}

const typedName = "Anna Berglund Barbers";
const nameFromSentence = "Anna Berglund Barbers cuts hair beside the old harbour every single day";

// App creation starts child processes. Give each naming case its own deadline on busy runners.
test.each([
  {
    scenario: "keeps a locally typed name verbatim after trimming",
    options: { name: ` ${typedName} `, nameTyped: true },
    check: (actual: unknown) => expect(actual).toBe(typedName),
  },
  {
    scenario: "masks a hosted name while keeping its business description",
    options: { name: typedName },
    check: (actual: unknown) => {
      expect(actual).not.toContain("Berglund");
      expect(actual).toContain("Barbers");
    },
  },
  {
    scenario: "uses the site's business name when none is supplied",
    options: {},
    check: (actual: unknown) => expect(actual).toBe("Harbour"),
  },
  {
    scenario: "keeps a locally typed name that repeats the source sentence",
    options: { name: nameFromSentence, nameTyped: true },
    check: (actual: unknown) => expect(actual).toBe(nameFromSentence),
  },
  {
    scenario: "rewrites a hosted name that repeats the source sentence",
    options: { name: nameFromSentence },
    check: (actual: unknown) => expect(actual).not.toContain("cuts hair beside the old harbour"),
  },
] as const)(
  "website naming $scenario (T3709)",
  async ({ options, check }) => {
    const input = namedSite(`${nameFromSentence}.`);
    state.artifact = "/this-fixture-does-not-exist";
    state.descriptions = [];
    state.sampleRequests = [];
    vi.stubEnv("SMITHABLE_DRAFT", "files");
    try {
      expect(input.personalMap?.entries.map((entry) => entry.original)).toContain("Anna Berglund");
      const dir = join(tempDir("website-typed-name-"), "app");
      const made = await create(dir, quiet, "barbers", {
        websiteInput: input,
        ...options,
        yes: true,
        unattended: true,
        admin: "owner@example.test",
        pictureData: false,
      });
      expect(made).toBe(0);
      const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
      check(new YamlEditor(spec).get(["app", "name"]));
      // What a model is asked never has it.
      expect(JSON.stringify([state.descriptions, state.sampleRequests])).not.toContain("Berglund");
    } finally {
      vi.unstubAllEnvs();
    }
  },
  60_000,
);

test("a site whose purpose nobody can read keeps the starter the model picked", async () => {
  const url = "https://business.example/";
  const business = {
    "@type": "LocalBusiness",
    name: "Harbour",
    url,
    telephone: "+3581812345",
    email: "hello@business.example",
    openingHours: "Mo-Fr 08:00-17:00",
    address: { streetAddress: "Storgatan 1", addressLocality: "Harbour" },
  };
  const html = `<html lang="en"><meta property="og:site_name" content="Harbour"><script type="application/ld+json">${JSON.stringify(business)}</script><h1>Harbour</h1><nav><a href="/cakes">Cakes</a><a href="/about">About</a></nav></html>`;
  const text = "Cakes and bread by the harbour.";
  const facts = extractSiteFacts(html, url);
  expect(sampleSiteFocus(facts)).toBeUndefined();
  state.artifact = "/this-fixture-does-not-exist";
  state.picks = "business";
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  try {
    const dir = join(tempDir("website-no-purpose-"), "app");
    const made = await create(dir, quiet, undefined, {
      websiteInput: parseWebsiteInput({
        version: 1,
        facts,
        images: [],
        sourceCorpus: { version: 1, pages: [{ id: "p1", text, sha256: digest(text) }] },
        originals: [],
        authorization: { id: "auth", site: url, images: false },
      }),
      yes: true,
      unattended: true,
      admin: "owner@example.test",
      pictureData: false,
      stopAt: "content",
    });
    expect(made).toBe(0);
    const kinds = (spec = "") => Object.keys(new YamlEditor(spec).get(["models"]) as object);
    expect(kinds(readFileSync(join(dir, "smithable.yml"), "utf8"))).toEqual(
      kinds(STARTERS.business?.["smithable.yml"]),
    );
  } finally {
    state.picks = "barbers";
    vi.unstubAllEnvs();
  }
});

/** A sample draft of that site, saved, and what its resume answers. */
async function savedDraft(
  given: { name?: string; admin?: string; business?: string; more?: string } = {},
) {
  state.artifact = "/this-fixture-does-not-exist";
  const dir = join(tempDir("website-saved-draft-"), "app");
  const made = await create(dir, quiet, "barbers", {
    websiteInput: namedSite("Haircuts by the harbour.", given.business, given.more),
    ...(given.name ? { name: given.name, nameTyped: true } : {}),
    yes: true,
    unattended: true,
    admin: given.admin ?? "owner@example.test",
    pictureData: false,
    stopAt: "content",
  });
  expect(made).toBe(0);
  return dir;
}
const resume = async (dir: string, typed: { name?: string; admin?: string } = {}) => {
  const errors: string[] = [];
  const io = { out: () => {}, err: (message: string) => void errors.push(message) };
  const code = await buildDraft(dir, io, typed);
  const said = `${code} ${errors.join("")}`;
  // Never a word of the site's people in what is said.
  expect(said).not.toMatch(/Anna|Berglund|anna@|maria@/i);
  return said;
};
const websiteOf = (dir: string) => {
  const read = readDraft(dir);
  if (typeof read === "string" || !read.website) throw new Error("no website draft");
  return { ...read, website: read.website };
};
const inFile = (dir: string, file: string, path: string[]) =>
  new YamlEditor(readFileSync(join(dir, file), "utf8")).get(path);
const MAIL =
  '<a href="mailto:anna@business.example">A</a><a href="mailto:maria@business.example">M</a>';

test("a resumed draft's own word for its name counts for nothing: the owner types it again (T3709, T3723)", async () => {
  const typed = "Anna Berglund Barbers";
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  try {
    const dir = await savedDraft({ name: typed });
    for (const key of ["authoritativeName", "authoritativeAdmin", "businessName"])
      expect(websiteOf(dir).website).not.toHaveProperty(key);
    const refused = /^1 The app's name .*--name/;
    expect(await resume(dir)).toMatch(refused);
    // Written into the draft by hand, or left by an older one: the same.
    const tampered = websiteOf(dir);
    Object.assign(tampered.website, { authoritativeName: typed, businessName: typed });
    writeDraft(dir, tampered);
    expect(websiteOf(dir).website.businessName).toBe(typed);
    expect(await resume(dir)).toMatch(refused);
    // Another name than the draft's confirms nothing, and nothing is built.
    expect(await resume(dir, { name: "Anna" })).toMatch(/^2 /);
    expect(existsSync(join(dir, "package.json"))).toBe(false);
    expect(await resume(dir, { name: typed })).toMatch(/^0 /);
    expect(inFile(dir, "smithable.yml", ["app", "name"])).toBe(typed);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("an ordinary draft resumes with nothing typed, here, moved, or saved by an older engine (T3723)", async () => {
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  try {
    const dir = await savedDraft();
    expect(inFile(dir, "smithable.yml", ["app", "name"])).toBe("Harbour");
    const moved = join(tempDir("website-moved-draft-"), "elsewhere");
    cpSync(dir, moved, { recursive: true });
    const older = join(tempDir("website-older-draft-"), "app");
    cpSync(dir, older, { recursive: true });
    const saved = websiteOf(older);
    Object.assign(saved.website, {
      businessName: "Harbour",
      authoritativeAdmin: "owner@example.test",
    });
    writeDraft(older, saved);
    for (const at of [dir, moved, older]) {
      expect(await resume(at)).toMatch(/^0 /);
      expect(inFile(at, "smithable.yml", ["app", "name"])).toBe("Harbour");
      expect(inFile(at, "smithable.auth.yml", ["admins"])).toEqual(["owner@example.test"]);
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a sole trader's own name is confirmed by its owner (T3723)", async () => {
  const name = "Greta Holm";
  const declared = JSON.stringify({
    "@type": "LocalBusiness",
    name,
    url: "https://business.example/",
  });
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  try {
    const dir = await savedDraft({
      business: name,
      more: `<script type="application/ld+json">${declared}</script>`,
    });
    expect(inFile(dir, "smithable.yml", ["app", "name"])).toBe(name);
    const said = await resume(dir);
    expect(said).toMatch(/^1 The app's name .*--name/);
    expect(said).not.toContain("Greta");
    expect(await resume(dir, { name })).toMatch(/^0 /);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a draft without sign-in resumes, and has no administrator to confirm (T3723)", async () => {
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  try {
    const dir = await savedDraft();
    for (const [file, text] of Object.entries({
      "smithable.yml":
        "smithable: 0.1\napp: { name: Harbour }\nmodels:\n  Post: { fields: { title: string! } }\npages:\n  posts: { crud: Post }\n",
      "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\n",
      "smithable.content.yml": "smithableContent: 0.1\n",
    }))
      writeFileSync(join(dir, file), text);
    for (const file of ["samples", "smithable.ux.yml", "smithable.assets.json"])
      rmSync(join(dir, file), { recursive: true, force: true });
    expect(await resume(dir, { admin: "owner@example.test" })).toMatch(/^2 /);
    expect(await resume(dir)).toMatch(/^0 /);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("an administrator with an address of the site is confirmed by typing it, and nothing is changed (T3723)", async () => {
  const mine = "anna@business.example";
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  try {
    const dir = await savedDraft({ admin: mine, more: MAIL });
    const auth = () => readFileSync(join(dir, "smithable.auth.yml"), "utf8");
    const before = auth();
    const refused = /^1 An administrator's address .*--admin/;
    expect(await resume(dir)).toMatch(refused);
    const claimed = websiteOf(dir);
    claimed.website.authoritativeAdmin = mine;
    writeDraft(dir, claimed);
    expect(await resume(dir)).toMatch(refused);
    // One the draft does not have is refused, never added.
    expect(await resume(dir, { admin: "other@example.test" })).toMatch(/^2 /);
    expect(auth()).toBe(before);
    // Only the confirmed entry: another address of the site beside it still stops.
    writeFileSync(
      join(dir, "smithable.auth.yml"),
      before.replace(/^admins:.*(?:\n\s+-.*)*/m, `admins: [${mine}, maria@business.example]`),
    );
    expect(await resume(dir, { admin: mine })).toMatch(/^1 Another administrator's address/);
    expect(existsSync(join(dir, "package.json"))).toBe(false);
    writeFileSync(join(dir, "smithable.auth.yml"), before);
    expect(await resume(dir, { admin: mine.toUpperCase() })).toMatch(/^0 /);
    expect(auth()).toBe(before);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a draft whose saved site data cannot be read is not built, and stays (T3723)", async () => {
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  try {
    const dir = await savedDraft();
    const broken = websiteOf(dir);
    broken.website.personalMap.key = "none";
    writeDraft(dir, broken);
    expect(await resume(dir)).toMatch(/^1 What the draft keeps of its site cannot be read/);
    expect(websiteOf(dir).website.personalMap.key).toBe("none");
    expect(existsSync(join(dir, "package.json"))).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a saved draft with pages of filler builds as it was saved (T3720)", async () => {
  state.artifact = "/this-fixture-does-not-exist";
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  const dir = join(tempDir("website-older-draft-"), "app");
  const SPEC = ["smithable.yml", "smithable.auth.yml", "smithable.content.yml"];
  const read = () => Object.fromEntries(SPEC.map((f) => [f, readFileSync(join(dir, f), "utf8")]));
  try {
    const made = await create(dir, quiet, "barbers", {
      websiteInput: namedSite("Haircuts by the harbour."),
      name: "Corner Barbers",
      nameTyped: true,
      yes: true,
      unattended: true,
      admin: "owner@example.test",
      pictureData: false,
      stopAt: "content",
    });
    expect(made).toBe(0);
    // As an older engine placed a source page: its own page, public, with the fixed words.
    const files = read();
    const result = applyOperations(
      { spec: files["smithable.yml"] ?? "", auth: files["smithable.auth.yml"] },
      [{ op: "addLandingPage", args: { page: "website2", route: "/website2" } }],
    );
    if (!result.ok || !result.files.auth) throw new Error("Could not make the older draft");
    const content = new YamlEditor(files["smithable.content.yml"] ?? "");
    content.put(["pages", "website2"], { title: "Overview 2", hero: { title: "Overview 2" } });
    writeFileSync(join(dir, "smithable.yml"), result.files.spec);
    writeFileSync(join(dir, "smithable.auth.yml"), result.files.auth);
    writeFileSync(join(dir, "smithable.content.yml"), content.text);
    const saved = read();
    expect(saved["smithable.yml"]).toContain("website2");
    expect(await buildDraft(dir, quiet, { name: "Corner Barbers" })).toBe(0);
    expect(existsSync(join(dir, "package.json"))).toBe(true);
    expect(read()).toEqual(saved);
  } finally {
    vi.unstubAllEnvs();
  }
});

test.each([
  ["failed", undefined, [], "this app, so it starts"],
  ["an empty object", {}, [], "this app, so it starts"],
  ["partial", { Service: [{ name: "Fringe trim", minutes: 10 }] }, ["Service"], "2 of its 3 kinds"],
  [
    "whole",
    {
      Service: [{ name: "Fringe trim", summary: "Ask Anna Berglund.", minutes: 10 }],
      Barber: [{ name: "Robin" }],
      TimeOff: [{ barber: "Robin", from: "2026-12-14T09:00", until: "2026-12-14T12:00" }],
    },
    ["Barber", "Service", "TimeOff"],
    undefined,
  ],
])(
  "a website's app has no record of the starter's, public ones least of all: an answer that is %s (T3738)",
  async (_, answer, models, said) => {
    vi.stubEnv("SMITHABLE_DRAFT", "files");
    state.sampleAnswer = () => {
      if (!answer) throw new Error("the model is down");
      return JSON.stringify(answer);
    };
    state.artifact = "/this-fixture-does-not-exist";
    const dir = join(tempDir("website-records-"), "app");
    const out: string[] = [];
    const io = { out: (text: string) => void out.push(text), err: () => {} };
    const check = () => {
      const files = existsSync(join(dir, "samples")) ? readdirSync(join(dir, "samples")) : [];
      expect(files.sort()).toEqual(models.map((m) => `${m}.yml`));
      const texts = files.map((f) => readFileSync(join(dir, "samples", f), "utf8")).join("\n");
      // The starter's barbers and services, and the site's own person.
      expect(texts).not.toMatch(/behind the chair|Beard trim|hot towel|Berglund/);
      if (models.length) expect(texts).toContain("Fringe trim");
    };
    try {
      const made = await create(dir, io, "barbers", {
        websiteInput: namedSite("Haircuts by the harbour."),
        yes: true,
        unattended: true,
        admin: "owner@example.test",
        pictureData: false,
        stopAt: "content",
      });
      expect(made).toBe(0);
      const notes = out.filter((line) => line.startsWith("No example records"));
      expect(notes).toHaveLength(said ? 1 : 0);
      if (said) expect(notes[0]).toContain(said);
      expect(notes.join("")).not.toMatch(/Harbour|Anna|Service|Barber/);
      check();
      // The saved draft builds with those same records, or generated ones.
      expect(await resume(dir)).toMatch(/^0 /);
      check();
    } finally {
      state.sampleAnswer = undefined;
      vi.unstubAllEnvs();
    }
  },
);

/** A site's build whose last check finds the site's address in a file, or fails. */
async function stoppedBuild() {
  const { extractSiteFacts } = await import("./site-facts.js");
  const { parseWebsiteInput } = await import("./website-input.js");
  const url = "https://business.example/";
  const html =
    '<meta property="og:site_name" content="Harbour"><h1>Harbour</h1><a href="mailto:hello@example.test">Email</a>';
  const input = parseWebsiteInput({
    version: 1,
    facts: extractSiteFacts(html, url),
    images: [],
    sourceCorpus: { version: 1, pages: [] },
    originals: [],
    authorization: { id: "auth", site: url, images: false },
  });
  state.artifact = "/this-fixture-does-not-exist";
  state.codeContact = "hello@example.test";
  const dir = join(tempDir("website-stop-"), "app");
  // A file there before the build (a prepared lockfile) stays; only what the build made goes.
  mkdirSync(dir);
  writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  const errors: string[] = [];
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  try {
    expect(
      await create(dir, { ...quiet, err: (message) => errors.push(message) }, "barbers", {
        websiteInput: input,
        yes: true,
        unattended: true,
        admin: "owner@example.test",
        pictureData: false,
      }),
    ).toBe(1);
    return { dir, said: errors.join("") };
  } finally {
    state.codeContact = "";
    state.checkFailure = "";
    vi.unstubAllEnvs();
  }
}

test("a build stopped on the source's contact in generated code names the file and removes only what it made (T2561)", async () => {
  const { dir, said } = await stoppedBuild();
  expect(said).toContain("source contact details (src/contact.ts)");
  expect(said).toContain("a folder of its own, now removed");
  expect(readdirSync(dir)).toEqual(["pnpm-lock.yaml"]);
  expect(readFileSync(join(dir, "pnpm-lock.yaml"), "utf8")).toBe("lockfileVersion: 9\n");
});

test("a last check that fails some other way says nothing of what it read (T3985)", async () => {
  state.checkFailure = "Could not parse /home/someone/app: name: Torvald Lindgren";
  const { said } = await stoppedBuild();
  expect(said).toContain("The final check of the website's files could not run");
  expect(said).not.toMatch(/Torvald|Lindgren|someone/);
});

test("the existing hosted replacement enables library selection only for website jobs", async () => {
  const module = await import("./new.js"),
    seen: boolean[] = [];
  const mock = vi
    .spyOn(module, "create")
    .mockImplementation(async (_dir, _io, _starter, options) => {
      seen.push(options?.pictureData === true);
      return 1;
    });
  try {
    const control = {
      stage: () => {},
      assumptions: () => {},
      usage: () => {},
      diagnostic: () => {},
      arrive: () => {
        throw new Error("The failed draft should not arrive.");
      },
    };
    const input = { version: 1 } as import("./website-input.js").WebsiteGenerationInput;
    await replaceProject(
      tempDir("website-replace-"),
      quiet,
      { website: { input: { version: 1, sha256: "a".repeat(64) } } },
      () => {},
      { ...control, websiteInput: input },
    );
    await replaceProject(
      tempDir("ordinary-replace-"),
      quiet,
      { describe: "A calendar" },
      () => {},
      control,
    );
    expect(seen).toEqual([true, false]);
  } finally {
    mock.mockRestore();
  }
});

test("explicit full-content input preserves the source language and requested copy", async () => {
  const text = "Välkommen till vår lilla salong vid hamnen.";
  const source = parseWebsiteInput({
    version: 1,
    options: { contentMode: "full" },
    facts: extractSiteFacts(
      '<html lang="sv-FI"><head><meta property="og:site_name" content="Harbour"></head><body><a href="tel:+3581812345">Ring</a><a href="mailto:hello@example.test">Skriv till oss</a></body></html>',
      "https://business.example/",
    ),
    images: [],
    originals: [],
    sourceCorpus: { version: 1, pages: [{ id: "p1", text, sha256: digest(text) }] },
    authorization: { id: "local-owner", site: "https://business.example/", images: false },
  });
  const dir = join(tempDir("website-full-build-"), "app");
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  state.copiedText = text;
  try {
    vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
    const calls = state.descriptions.length;
    expect(
      await create(dir, quiet, "barbers", {
        websiteInput: source,
        yes: true,
        unattended: true,
        installed: true,
      }),
    ).toBe(1);
    expect(state.descriptions).toHaveLength(calls);
    vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "");
    const report: string[] = [];
    expect(
      await create(dir, { ...quiet, out: (message) => report.push(message) }, "barbers", {
        websiteInput: source,
        yes: true,
        unattended: true,
        admin: "owner@example.test",
        installed: true,
      }),
    ).toBe(0);
    expect(state.draftLanguage).toBe("sv");
    expect(report.join("")).toContain("Website draft language: Swedish (page language tag).");
    expect(state.descriptions.at(-1)).toContain(text);
    expect(state.descriptions.at(-1)).toContain("actual items as inline content");
    expect(state.descriptions.at(-1)).not.toContain("write new prose");
    const content = readFileSync(join(dir, "smithable.content.yml"), "utf8");
    expect(new YamlEditor(content).get(["language"])).toBe("sv");
    expect(content).toContain(text);
    expect(content).not.toContain("People and contact details are samples");

    const incomplete = join(tempDir("website-full-incomplete-"), "app");
    const errors: string[] = [];
    state.privacyOnly = true;
    expect(
      await create(incomplete, { ...quiet, err: (message) => errors.push(message) }, "barbers", {
        websiteInput: source,
        yes: true,
        unattended: true,
        installed: true,
      }),
    ).toBe(1);
    expect(errors.join("")).toContain("The website draft has no landing page.");
    expect(existsSync(incomplete)).toBe(false);

    state.privacyOnly = false;
    state.exposeDuringPlacement = true;
    errors.length = 0;
    expect(
      await create(incomplete, { ...quiet, err: (message) => errors.push(message) }, "barbers", {
        websiteInput: source,
        yes: true,
        unattended: true,
        installed: true,
      }),
    ).toBe(1);
    expect(errors.join("")).toContain(
      "The website draft would expose private records to visitors.",
    );
    expect(existsSync(incomplete)).toBe(false);
  } finally {
    state.copiedText = "";
    state.privacyOnly = false;
    state.exposeDuringPlacement = false;
    vi.unstubAllEnvs();
  }
});

test("the owner is told what a website's pages tell of and the app has no page for, in its final words (T5398)", async () => {
  const text = "A small salon by the harbour.";
  const source = parseWebsiteInput({
    version: 1,
    options: {},
    facts: extractSiteFacts(
      '<html lang="en"><head><meta property="og:site_name" content="Harbour"></head><body><a href="tel:+3581812345">Call</a><a href="mailto:hello@example.test">Write to us</a></body></html>',
      "https://business.example/",
    ),
    images: [],
    originals: [],
    sourceCorpus: { version: 1, pages: [{ id: "p1", text, sha256: digest(text) }] },
    authorization: { id: "local-owner", site: "https://business.example/", images: false },
  });
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const made = async (tells: string[]) => {
    state.tells = tells;
    const out: string[] = [];
    const heard: string[] = [];
    const dir = join(tempDir("website-tells-"), "app");
    const status = await create(dir, { ...quiet, out: (line) => void out.push(line) }, "barbers", {
      websiteInput: source,
      yes: true,
      unattended: true,
      admin: "owner@example.test",
      installed: true,
      onAssumptions: (list) => void heard.push(...list.map((a) => a.chosen)),
    });
    expect(status, out.join("")).toBe(0);
    const line = heard.filter((said) => said.startsWith("They tell of"));
    for (const said of line) expect(out.join("")).toContain(said);
    // Nothing is taken out of the page.
    const items = new YamlEditor(readFileSync(join(dir, "smithable.content.yml"), "utf8")).get([
      "pages",
      "home",
      "features",
      "items",
    ]);
    expect(items).toHaveLength(tells.length);
    return line;
  };
  try {
    // The barbers' own page of services is a place for the second.
    expect(await made(["Cake gallery", "Our services"])).toEqual([
      "They tell of “Cake gallery”. The app has no page for it: it is text only.",
    ]);
    expect(await made(["Our services"])).toEqual([]);
    const [masked] = await made(["Parties hello@example.test"]);
    expect(masked).toContain("Parties");
    expect(masked).not.toContain("hello@example.test");
  } finally {
    state.tells = [];
    vi.unstubAllEnvs();
  }
}, 60_000);

test("actual copy-repair branch retains earlier spec/auth sample fields and YAML shape", async () => {
  const text = "These ten very familiar words are copied from our website.";
  const source = parseWebsiteInput({
    version: 1,
    facts: extractSiteFacts(
      '<meta property="og:site_name" content="Harbour"><a href="tel:+3581812345">Call</a><a href="mailto:a@example.test">Email</a>',
      "https://business.example/",
    ),
    images: [],
    originals: [],
    sourceCorpus: { version: 1, pages: [{ id: "p1", text, sha256: digest(text) }] },
    authorization: { id: "owner", site: "https://business.example/", images: false },
  });
  const dir = join(tempDir("website-copy-sidecar-"), "app");
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  state.personalEmail = "a@example.test";
  state.sampleRequests.length = 0;
  try {
    expect(
      await create(dir, quiet, "barbers", {
        websiteInput: source,
        yes: true,
        unattended: true,
        admin: "owner@example.test",
        installed: true,
      }),
    ).toBe(0);
    const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
    const auth = readFileSync(join(dir, "smithable.auth.yml"), "utf8");
    const content = readFileSync(join(dir, "smithable.content.yml"), "utf8");
    expect(spec).not.toContain(text);
    expect(content).not.toContain(text);
    // The records are drafted before the copy repair: still none of the site's words or people.
    expect(state.sampleRequests).toHaveLength(1);
    expect(state.sampleRequests[0]).not.toContain("These ten very familiar words");
    expect(state.sampleRequests[0]).not.toContain("a@example.test");
    expect(spec.trimStart()).not.toMatch(/^[{]/);
    expect(auth.trimStart()).not.toMatch(/^[{]/);
    expect(content.trimStart()).not.toMatch(/^[{]/);
    expect(content).toContain("# What people read.");
    const sidecar = JSON.parse(readFileSync(join(dir, "smithable.website.json"), "utf8"));
    expect(sidecar.sampleFields).toContainEqual({
      file: "smithable.yml",
      path: ["app", "description"],
    });
    expect(sidecar.sampleFields).toContainEqual({
      file: "smithable.auth.yml",
      path: ["roles", "admin", "description"],
    });
  } finally {
    state.personalEmail = "";
    vi.unstubAllEnvs();
  }
});

test("a build works in a folder of its own: a stop leaves every path of the person's as it was (T2561)", async () => {
  const { buildAside, BUILDING } = await import("./new.js");
  const dir = tempDir("website-aside-");
  const outside = tempDir("website-outside-");
  mkdirSync(join(dir, "src"), { mode: 0o700 });
  writeFileSync(join(dir, "src/keep.ts"), "theirs\n");
  writeFileSync(join(dir, "draft.yml"), "private\n", { mode: 0o600 });
  linkSync(join(dir, "draft.yml"), join(outside, "twin.yml"));
  writeFileSync(join(outside, "lock.yaml"), "lockfileVersion: 9\n");
  symlinkSync(join(outside, "lock.yaml"), join(dir, "pnpm-lock.yaml"));
  mkdirSync(join(dir, "node_modules/x"), { recursive: true });
  execFileSync("mkfifo", [join(dir, "pipe")]);
  const before = (path: string) => {
    const s = lstatSync(join(dir, path));
    return [s.ino, s.mode, s.isSymbolicLink() ? readlinkSync(join(dir, path)) : ""];
  };
  const paths = ["src", "src/keep.ts", "draft.yml", "pnpm-lock.yaml", "pipe"];
  const was = paths.map(before);
  // The build rewrites, replaces, deletes and adds, then stops.
  const code = await buildAside(
    dir,
    () => {},
    async (at) => {
      writeFileSync(join(at, "draft.yml"), "made\n");
      rmSync(join(at, "src"), { recursive: true });
      writeFileSync(join(at, "src"), "made\n");
      writeFileSync(join(at, "made.ts"), "made\n");
      writeFileSync(join(at, "node_modules/x/made.js"), "made\n");
      return 1;
    },
  );
  expect(code).toBe(1);
  expect(paths.map(before)).toEqual(was);
  expect(readFileSync(join(dir, "draft.yml"), "utf8")).toBe("private\n");
  expect(statSync(join(outside, "twin.yml")).ino).toBe(statSync(join(dir, "draft.yml")).ino);
  expect(readFileSync(join(outside, "lock.yaml"), "utf8")).toBe("lockfileVersion: 9\n");
  expect(readdirSync(dir).sort()).toEqual([
    "draft.yml",
    "node_modules",
    "pipe",
    "pnpm-lock.yaml",
    "src",
  ]);
  expect(existsSync(join(dir, BUILDING))).toBe(false);
  // The prepared dependencies are moved, not copied: what the build installed there stays.
  expect(readdirSync(join(dir, "node_modules/x"))).toEqual(["made.js"]);
  // A build that throws leaves the folder the same way.
  await expect(
    buildAside(
      dir,
      () => {},
      async (at) => {
        writeFileSync(join(at, "draft.yml"), "made\n");
        throw new Error("broke");
      },
    ),
  ).rejects.toThrow("broke");
  expect(readFileSync(join(dir, "draft.yml"), "utf8")).toBe("private\n");
  expect(existsSync(join(dir, BUILDING))).toBe(false);
});

test("a build that succeeds replaces the folder's files with its own, in one pass at the end (T2561)", async () => {
  const { buildAside, BUILDING } = await import("./new.js");
  const dir = join(tempDir("website-aside-"), "app");
  mkdirSync(dir);
  writeFileSync(join(dir, "draft.yml"), "draft\n");
  writeFileSync(join(dir, "gone.png"), "picture\n");
  // A file the build did not produce is never read: one nobody may read stays, untouched.
  writeFileSync(join(dir, "secret.txt"), "theirs\n", { mode: 0o000 });
  mkdirSync(join(dir, "node_modules"));
  // A file the build leaves as it was stays the folder's own, hard link included.
  linkSync(join(dir, "draft.yml"), join(dir, "..", "twin.yml"));
  execFileSync("mkfifo", [join(dir, "pipe")]);
  const code = await buildAside(
    dir,
    () => {},
    async (at) => {
      // Nothing reaches the folder while the build runs.
      writeFileSync(join(at, "app.ts"), "built\n");
      rmSync(join(at, "gone.png"));
      expect(readdirSync(dir).sort()).toEqual([
        BUILDING,
        "draft.yml",
        "gone.png",
        "pipe",
        "secret.txt",
      ]);
      return 0;
    },
  );
  expect(code).toBe(0);
  expect(readdirSync(dir).sort()).toEqual([
    "app.ts",
    "draft.yml",
    "node_modules",
    "pipe",
    "secret.txt",
  ]);
  expect(statSync(join(dir, "secret.txt")).mode & 0o777).toBe(0);
  expect(statSync(join(dir, "draft.yml")).nlink).toBe(2);
  expect(readFileSync(join(dir, "app.ts"), "utf8")).toBe("built\n");
});

test("a build never reuses a folder it did not make, and says how to finish one a crash left (T2561)", async () => {
  const { buildAside, BUILDING } = await import("./new.js");
  const dir = tempDir("website-aside-");
  const outside = tempDir("website-outside-");
  writeFileSync(join(dir, "draft.yml"), "draft\n");
  const run = vi.fn(async () => 0);
  for (const make of [
    () => mkdirSync(join(dir, BUILDING)),
    () => writeFileSync(join(dir, BUILDING), ""),
    () => symlinkSync(outside, join(dir, BUILDING)),
  ]) {
    make();
    const errors: string[] = [];
    expect(await buildAside(dir, (m) => errors.push(m), run)).toBe(1);
    expect(errors.join("")).toContain("was not made by this build");
    rmSync(join(dir, BUILDING), { recursive: true });
  }
  mkdirSync(join(dir, BUILDING));
  writeFileSync(join(dir, BUILDING, ".moving"), "");
  const errors: string[] = [];
  expect(await buildAside(dir, (m) => errors.push(m), run)).toBe(1);
  expect(errors.join("")).toContain("stopped while moving its files in");
  expect(run).not.toHaveBeenCalled();
  expect(readdirSync(outside)).toEqual([]);
  expect(readdirSync(join(dir, BUILDING))).toEqual([".moving"]);
});

test("a new build restores prepared packages after its previous process goes away", async () => {
  const { buildAside, BUILDING } = await import("./new.js");
  const dir = tempDir("website-abandoned-build-");
  const at = join(dir, BUILDING);
  mkdirSync(join(at, "node_modules"), { recursive: true });
  writeFileSync(join(at, "node_modules", "prepared"), "packages from before the build");
  writeFileSync(join(at, "pnpm-lock.yaml"), "lock from before the build");
  writeFileSync(join(at, "abandoned"), "partial output");
  const marker = join(at, BUILDING);
  const prepared = ["node_modules", "pnpm-lock.yaml"];
  const run = vi.fn(async (next: string) => {
    expect(existsSync(join(next, "abandoned"))).toBe(false);
    expect(readFileSync(join(next, "node_modules", "prepared"), "utf8")).toBe(
      "packages from before the build",
    );
    expect(readFileSync(join(next, "pnpm-lock.yaml"), "utf8")).toBe("lock from before the build");
    return 0;
  });

  writeFileSync(marker, JSON.stringify({ pid: process.pid, prepared }), { mode: 0o600 });
  expect(await buildAside(dir, () => {}, run)).toBe(1);
  expect(run).not.toHaveBeenCalled();

  const dead = Number(execFileSync(process.execPath, ["-p", "process.pid"], { encoding: "utf8" }));
  writeFileSync(marker, JSON.stringify({ pid: dead, prepared }));
  expect(await buildAside(dir, () => {}, run)).toBe(0);
  expect(run).toHaveBeenCalledOnce();
  expect(readdirSync(dir).sort()).toEqual(["node_modules", "pnpm-lock.yaml"]);
});

test("a stop while the build runs moves the prepared dependencies back and removes its folder (T2561)", async () => {
  const { buildAside, BUILDING, STOPPED_UNCHANGED } = await import("./new.js");
  const dir = tempDir("website-aside-");
  writeFileSync(join(dir, "draft.yml"), "draft\n");
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  const errors: string[] = [];
  try {
    await buildAside(
      dir,
      (m) => errors.push(m),
      async (at) => {
        // Stopped after the prepared ones were moved aside and before the final pass.
        expect(existsSync(join(at, "node_modules"))).toBe(true);
        writeFileSync(join(at, "app.ts"), "made\n");
        process.emit("SIGINT", "SIGINT");
        return 1;
      },
    );
    expect(exit).toHaveBeenCalledWith(130);
  } finally {
    exit.mockRestore();
  }
  expect(errors.join("")).toContain(STOPPED_UNCHANGED);
  expect(readdirSync(dir).sort()).toEqual(["draft.yml", "node_modules", "pnpm-lock.yaml"]);
  expect(existsSync(join(dir, BUILDING))).toBe(false);
});

test("a build never writes through a link and removes only what it copied (T2561)", async () => {
  const { buildAside } = await import("./new.js");
  const dir = tempDir("website-aside-");
  const outside = tempDir("website-outside-");
  writeFileSync(join(outside, "theirs.txt"), "theirs\n");
  // A link where the marker goes, and one where the build writes.
  symlinkSync(join(outside, "theirs.txt"), join(dir, ".moving"));
  mkdirSync(join(dir, "src"));
  symlinkSync(join(outside, "theirs.txt"), join(dir, "src/app.ts"));
  // A folder the build removes, with a pipe in it that was never copied.
  mkdirSync(join(dir, "old"));
  writeFileSync(join(dir, "old/made.ts"), "old\n");
  execFileSync("mkfifo", [join(dir, "old/pipe")]);
  const errors: string[] = [];
  const code = await buildAside(
    dir,
    (m) => errors.push(m),
    async (at) => {
      expect(existsSync(join(at, "src/app.ts"))).toBe(false);
      writeFileSync(join(at, "src/app.ts"), "built\n");
      rmSync(join(at, "old"), { recursive: true });
      return 0;
    },
  );
  expect(code).toBe(0);
  expect(readFileSync(join(outside, "theirs.txt"), "utf8")).toBe("theirs\n");
  expect(lstatSync(join(dir, ".moving")).isSymbolicLink()).toBe(true);
  expect(lstatSync(join(dir, "src/app.ts")).isFile()).toBe(true);
  expect(readFileSync(join(dir, "src/app.ts"), "utf8")).toBe("built\n");
  expect(readdirSync(join(dir, "old"))).toEqual(["pipe"]);
});

test("a copy that fails moves the prepared dependencies back (T2561)", async () => {
  const { buildAside, BUILDING } = await import("./new.js");
  const dir = tempDir("website-aside-");
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "draft.yml"), "draft\n");
  const run = vi.fn(async () => 0);
  // A folder that can be listed but not entered: the copy fails part way.
  mkdirSync(join(dir, "locked"));
  writeFileSync(join(dir, "locked/a.ts"), "x");
  chmodSync(join(dir, "locked"), 0o600);
  try {
    await expect(buildAside(dir, () => {}, run)).rejects.toThrow();
  } finally {
    chmodSync(join(dir, "locked"), 0o700);
  }
  expect(run).not.toHaveBeenCalled();
  expect(readdirSync(dir).sort()).toEqual(["draft.yml", "locked", "node_modules"]);
  expect(existsSync(join(dir, BUILDING))).toBe(false);
});

test("the build leaves linked dependencies, its marker's name and the person's own changes alone (T2561)", async () => {
  const { buildAside } = await import("./new.js");
  const dir = tempDir("website-aside-");
  const outside = tempDir("website-outside-");
  mkdirSync(join(outside, "modules"));
  symlinkSync(join(outside, "modules"), join(dir, "node_modules"));
  mkdirSync(join(dir, ".moving"));
  writeFileSync(join(dir, "gone.ts"), "old\n");
  writeFileSync(join(dir, "kept.ts"), "old\n");
  const errors: string[] = [];
  const code = await buildAside(
    dir,
    (m) => errors.push(m),
    async (at) => {
      // A linked node_modules is not moved in, so nothing is installed through it.
      expect(existsSync(join(at, "node_modules"))).toBe(false);
      rmSync(join(at, "gone.ts"));
      writeFileSync(join(at, "kept.ts"), "built\n");
      // The person changes both while the build runs.
      rmSync(join(dir, "gone.ts"));
      writeFileSync(join(dir, "gone.ts"), "theirs\n");
      rmSync(join(dir, "kept.ts"));
      writeFileSync(join(dir, "kept.ts"), "theirs\n");
      return 0;
    },
  );
  expect(code).toBe(0);
  expect(readdirSync(join(outside, "modules"))).toEqual([]);
  expect(lstatSync(join(dir, "node_modules")).isSymbolicLink()).toBe(true);
  expect(lstatSync(join(dir, ".moving")).isDirectory()).toBe(true);
  expect(readFileSync(join(dir, "gone.ts"), "utf8")).toBe("theirs\n");
  expect(readFileSync(join(dir, "kept.ts"), "utf8")).toBe("theirs\n");
  expect(errors.join("")).toContain("changed during the build");
});

test("a stop moves back only what the build moved, and the final pass never goes through a folder turned link (T2561)", async () => {
  const { buildAside } = await import("./new.js");
  const dir = tempDir("website-aside-");
  const outside = tempDir("website-outside-");
  writeFileSync(join(outside, "lock.yaml"), "theirs\n");
  symlinkSync(join(outside, "lock.yaml"), join(dir, "pnpm-lock.yaml"));
  mkdirSync(join(dir, "node_modules"));
  expect(
    await buildAside(
      dir,
      () => {},
      async (at) => {
        writeFileSync(join(at, "pnpm-lock.yaml"), "made\n");
        return 1;
      },
    ),
  ).toBe(1);
  expect(lstatSync(join(dir, "pnpm-lock.yaml")).isSymbolicLink()).toBe(true);
  expect(readFileSync(join(outside, "lock.yaml"), "utf8")).toBe("theirs\n");
  expect(lstatSync(join(dir, "node_modules")).isDirectory()).toBe(true);

  // A folder moved out and linked back during the build is never gone through.
  mkdirSync(join(dir, "lib"));
  writeFileSync(join(dir, "lib/a.ts"), "theirs\n");
  const errors: string[] = [];
  expect(
    await buildAside(
      dir,
      (m) => errors.push(m),
      async (at) => {
        rmSync(join(at, "lib/a.ts"));
        renameSync(join(dir, "lib"), join(outside, "lib"));
        symlinkSync(join(outside, "lib"), join(dir, "lib"));
        return 0;
      },
    ),
  ).toBe(0);
  expect(readFileSync(join(outside, "lib/a.ts"), "utf8")).toBe("theirs\n");
  expect(errors.join("")).toContain("changed during the build");
});

test("a folder the build removed is removed whole, without a line about a change (T2561)", async () => {
  const { buildAside } = await import("./new.js");
  const dir = tempDir("website-aside-");
  mkdirSync(join(dir, "old/deep"), { recursive: true });
  writeFileSync(join(dir, "old/deep/a.ts"), "old\n");
  const errors: string[] = [];
  expect(
    await buildAside(
      dir,
      (m) => errors.push(m),
      async (at) => {
        rmSync(join(at, "old"), { recursive: true });
        return 0;
      },
    ),
  ).toBe(0);
  expect(existsSync(join(dir, "old"))).toBe(false);
  expect(errors).toEqual([]);
});

test("a build whose packages are in place links them in as they are, and installs nothing through them (T2657)", async () => {
  const { buildAside } = await import("./new.js");
  const dir = tempDir("website-aside-");
  const outside = tempDir("website-outside-");
  mkdirSync(join(outside, "modules"));
  writeFileSync(join(outside, "modules", "kept.txt"), "theirs\n");
  symlinkSync(join(outside, "modules"), join(dir, "node_modules"));
  const code = await buildAside(
    dir,
    () => {},
    async (at) => {
      // Studio's replacement reads the project's packages through its link (drizzle-kit).
      expect(readlinkSync(join(at, "node_modules"))).toBe(join(outside, "modules"));
      expect(readFileSync(join(at, "node_modules", "kept.txt"), "utf8")).toBe("theirs\n");
      writeFileSync(join(at, "built.ts"), "built\n");
      return 0;
    },
    true,
  );
  expect(code).toBe(0);
  expect(readlinkSync(join(dir, "node_modules"))).toBe(join(outside, "modules"));
  expect(readdirSync(join(outside, "modules"))).toEqual(["kept.txt"]);
  expect(readFileSync(join(dir, "built.ts"), "utf8")).toBe("built\n");
});

test("a relative package link is linked in from one folder down, as written (T2657)", async () => {
  const { buildAside } = await import("./new.js");
  const dir = tempDir("website-aside-");
  mkdirSync(join(dir, "..", `${basename(dir)}-modules`));
  writeFileSync(join(dir, "..", `${basename(dir)}-modules`, "kept.txt"), "theirs\n");
  symlinkSync(`../${basename(dir)}-modules`, join(dir, "node_modules"));
  const code = await buildAside(
    dir,
    () => {},
    async (at) => {
      expect(readlinkSync(join(at, "node_modules"))).toBe(`../../${basename(dir)}-modules`);
      expect(readFileSync(join(at, "node_modules", "kept.txt"), "utf8")).toBe("theirs\n");
      return 0;
    },
    true,
  );
  expect(code).toBe(0);
  expect(readlinkSync(join(dir, "node_modules"))).toBe(`../${basename(dir)}-modules`);
});

test("a package link through a link is read as the system reads it, never normalised (T2659)", async () => {
  const { buildAside } = await import("./new.js");
  const dir = tempDir("website-aside-");
  const deep = tempDir("website-deep-");
  // alias/../modules: the system follows alias first, so it lands in deep/modules; a normalised
  // path would cut alias/.. away and land in the project's own decoy.
  mkdirSync(join(deep, "inner"));
  mkdirSync(join(deep, "modules"));
  writeFileSync(join(deep, "modules", "kept.txt"), "through the link\n");
  symlinkSync(join(deep, "inner"), join(dir, "alias"));
  mkdirSync(join(dir, "modules"));
  writeFileSync(join(dir, "modules", "kept.txt"), "normalised\n");
  symlinkSync("alias/../modules", join(dir, "node_modules"));
  const code = await buildAside(
    dir,
    () => {},
    async (at) => {
      expect(readlinkSync(join(at, "node_modules"))).toBe("../alias/../modules");
      expect(readFileSync(join(at, "node_modules", "kept.txt"), "utf8")).toBe("through the link\n");
      return 0;
    },
    true,
  );
  expect(code).toBe(0);
  expect(readlinkSync(join(dir, "node_modules"))).toBe("alias/../modules");
});
