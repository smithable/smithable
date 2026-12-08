import { execFileSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { applyOperations, YamlEditor } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { generationReceipt, startGeneration } from "./generation-job.js";
import { create } from "./new.js";
import { replaceProject, sync } from "./replace.js";
import { extractSiteFacts } from "./site-facts.js";
import { readSite } from "./site-fetch.js";
import { STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";
import { assetReview } from "./website-assets.js";
import { digest, installWebsiteInputCommand, parseWebsiteInput } from "./website-input.js";

const state = vi.hoisted(() => ({
  descriptions: [] as string[],
  sampleRequests: [] as string[],
  artifact: "",
  personalEmail: "",
  draftLanguage: undefined as string | undefined,
  copiedText: "",
  privacyOnly: false,
  exposeDuringPlacement: false,
  codeContact: "",
}));
vi.mock("@smithable/ai", async (original) => ({
  ...(await original<object>()),
  draftSamples: async (options: { description: string; ir: unknown }) => {
    state.sampleRequests.push(JSON.stringify(options));
    return { samples: {}, usage: [] };
  },
  clarifyProject: async (options: { description: string }) => {
    state.descriptions.push(options.description);
    return { starter: "barbers", questions: [], usage: [] };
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
      control?.beforeArrival();
      sync(incoming, target);
      return 0;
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
    for (let i = 0; i < 100 && generationReceipt(dir, "job")?.status === "running"; i++)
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
    expect(existsSync(join(dir, "samples"))).toBe(true);
    const { readdirSync } = await import("node:fs");
    for (const file of readdirSync(join(dir, "samples")).filter((name) => name.endsWith(".yml"))) {
      const text = readFileSync(join(dir, "samples", file), "utf8");
      expect(text).not.toContain("hello@example.test");
      expect(text).not.toContain("3581812345");
    }
    expect(assetReview(dir).diagnostics).toEqual([]);
    expect(existsSync(join(dir, "smithable.assets.json"))).toBe(true);
  } finally {
    vi.unstubAllEnvs();
    await new Promise<void>((done) => server.close(() => done()));
  }
  // Last resort (2026-11-08): it runs the real create pipeline once, which takes about 0.9 s
  // alone, 0.7 s of it the test runner loading the modules create reaches, and over 5 s under a
  // gate's load. What it proves is that pipeline end to end; lightening it is open (A's backlog).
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

test("a build stopped on the source's contact in generated code names the file and removes only what it made (T2561)", async () => {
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
    expect(errors.join("")).toContain("source contact details (src/contact.ts)");
    expect(errors.join("")).toContain("put back as it was when the build started");
    expect(readdirSync(dir)).toEqual(["pnpm-lock.yaml"]);
    expect(readFileSync(join(dir, "pnpm-lock.yaml"), "utf8")).toBe("lockfileVersion: 9\n");
  } finally {
    state.codeContact = "";
    vi.unstubAllEnvs();
  }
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
      beforeArrival: () => {},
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

test("a stopped build keeps every path that was there and removes what it made, inside kept folders too (T2561)", async () => {
  const { filesIn, keptIn, removeMade } = await import("./new.js");
  const dir = tempDir("website-made-");
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "node_modules/x"), { recursive: true });
  writeFileSync(join(dir, "src/keep.ts"), "export {};\n");
  writeFileSync(join(dir, "node_modules/x/index.js"), "\n");
  writeFileSync(join(dir, "src/contact.ts"), "theirs\n");
  writeFileSync(join(dir, "src/gone.ts"), "theirs\n");
  writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  const kept = keptIn(dir);
  expect([...kept.keys()]).not.toContain("node_modules/x");
  // A file that was there and the build wrote over gets back what it held.
  writeFileSync(join(dir, "src/contact.ts"), "made\n");
  writeFileSync(join(dir, "node_modules/x/made.js"), "\n");
  mkdirSync(join(dir, "src/routes"));
  writeFileSync(join(dir, "src/routes/a.ts"), "made\n");
  writeFileSync(join(dir, "smithable.yml"), "made\n");
  // The lockfile the install rewrote, and a file the build deleted, come back as they were.
  writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: 9\nmade: true\n");
  rmSync(join(dir, "src/gone.ts"));
  removeMade(dir, kept);
  expect(filesIn(dir).sort()).toEqual([
    "node_modules",
    "pnpm-lock.yaml",
    "src",
    "src/contact.ts",
    "src/gone.ts",
    "src/keep.ts",
  ]);
  expect(readFileSync(join(dir, "pnpm-lock.yaml"), "utf8")).toBe("lockfileVersion: 9\n");
  expect(readFileSync(join(dir, "src/gone.ts"), "utf8")).toBe("theirs\n");
  // A lockfile put in place as a link: the link comes back, its target outside is never written.
  const shared = tempDir("website-lock-");
  writeFileSync(join(shared, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  rmSync(join(dir, "pnpm-lock.yaml"));
  symlinkSync(join(shared, "pnpm-lock.yaml"), join(dir, "pnpm-lock.yaml"));
  const linked = keptIn(dir);
  writeFileSync(join(dir, "pnpm-lock.yaml"), "made: true\n");
  removeMade(dir, linked);
  expect(readFileSync(join(shared, "pnpm-lock.yaml"), "utf8")).toBe("made: true\n");
  // Replaced by a file, or deleted: the link comes back, pointing where it did.
  for (const undo of [
    () => {
      rmSync(join(dir, "pnpm-lock.yaml"));
      writeFileSync(join(dir, "pnpm-lock.yaml"), "made: true\n");
    },
    () => rmSync(join(dir, "pnpm-lock.yaml")),
  ]) {
    undo();
    removeMade(dir, linked);
    expect(readlinkSync(join(dir, "pnpm-lock.yaml"))).toBe(join(shared, "pnpm-lock.yaml"));
    expect(readFileSync(join(shared, "pnpm-lock.yaml"), "utf8")).toBe("made: true\n");
  }
  // An empty folder that was there and the build deleted comes back.
  mkdirSync(join(dir, "empty"));
  const withEmpty = keptIn(dir);
  rmSync(join(dir, "empty"), { recursive: true });
  removeMade(dir, withEmpty);
  expect(readdirSync(join(dir, "empty"))).toEqual([]);
  // The link's file deleted: nothing is written outside the project.
  rmSync(join(shared, "pnpm-lock.yaml"));
  removeMade(dir, linked);
  expect(existsSync(join(shared, "pnpm-lock.yaml"))).toBe(false);
  // A kept file replaced by a hard link to a file outside: the outside file is never written.
  const away = join(tempDir("website-away-"), "outside.txt");
  writeFileSync(away, "outside\n");
  writeFileSync(join(dir, "hard.txt"), "mine\n");
  const withHard = keptIn(dir);
  rmSync(join(dir, "hard.txt"));
  linkSync(away, join(dir, "hard.txt"));
  removeMade(dir, withHard);
  expect(readFileSync(away, "utf8")).toBe("outside\n");
  expect(readFileSync(join(dir, "hard.txt"), "utf8")).toBe("mine\n");
  // A hard link that was there and the build left alone stays one link.
  const twin = join(tempDir("website-twin-"), "twin.txt");
  linkSync(join(dir, "hard.txt"), twin);
  const withTwin = keptIn(dir);
  removeMade(dir, withTwin);
  expect(statSync(twin).ino).toBe(statSync(join(dir, "hard.txt")).ino);
  // A pipe the build never touched stays a pipe.
  execFileSync("mkfifo", [join(dir, "pipe")]);
  const withPipe = keptIn(dir);
  removeMade(dir, withPipe);
  expect(lstatSync(join(dir, "pipe")).isFIFO()).toBe(true);
  // The project folder itself turned into a link: nothing is removed through it.
  const real = tempDir("website-real-");
  const root = join(tempDir("website-root-"), "app");
  symlinkSync(real, root);
  writeFileSync(join(real, "mine.txt"), "mine\n");
  expect(() => removeMade(root, new Map())).toThrow(/link/);
  expect(() => removeMade(`${root}/`, new Map())).toThrow(/link/);
  expect(existsSync(join(real, "mine.txt"))).toBe(true);
  expect(readFileSync(join(dir, "src/contact.ts"), "utf8")).toBe("theirs\n");
  expect(readdirSync(join(dir, "node_modules/x")).sort()).toEqual(["index.js", "made.js"]);
});

test("a stopped build puts back a kept folder the build replaced, never writing through it, and files' modes (T2561)", async () => {
  const { keptIn, removeMade } = await import("./new.js");
  const dir = tempDir("website-made-");
  const outside = tempDir("website-outside-");
  mkdirSync(join(dir, "src"), { mode: 0o700 });
  writeFileSync(join(dir, "src/keep.ts"), "theirs\n");
  writeFileSync(join(dir, "draft.yml"), "private\n", { mode: 0o600 });
  const kept = keptIn(dir);
  // The folder became a file, then a link to a folder outside: it comes back a real folder.
  rmSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src"), "made\n");
  removeMade(dir, kept);
  expect(readFileSync(join(dir, "src/keep.ts"), "utf8")).toBe("theirs\n");
  rmSync(join(dir, "src"), { recursive: true });
  symlinkSync(outside, join(dir, "src"));
  removeMade(dir, kept);
  expect(lstatSync(join(dir, "src")).isDirectory()).toBe(true);
  expect(statSync(join(dir, "src")).mode & 0o777).toBe(0o700);
  expect(readdirSync(outside)).toEqual([]);
  // A file rewritten with another mode gets its own back.
  rmSync(join(dir, "draft.yml"));
  writeFileSync(join(dir, "draft.yml"), "made\n", { mode: 0o644 });
  removeMade(dir, kept);
  expect(statSync(join(dir, "draft.yml")).mode & 0o777).toBe(0o600);
  expect(readFileSync(join(dir, "draft.yml"), "utf8")).toBe("private\n");
});
