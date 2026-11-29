import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { expect, test, vi } from "vitest";
import { extractImageContexts } from "./image-context.js";
import { create } from "./new.js";
import { siteBundleResult } from "./site-bundle.js";
import { extractSiteFacts } from "./site-facts.js";
import { tempDir } from "./test-dir.js";
import {
  consumeWebsiteInput,
  digest,
  installedFullContent,
  installWebsiteInputCommand,
  parseWebsiteGenerationOptions,
  parseWebsiteInput,
} from "./website-input.js";

const quiet = { out: () => {}, err: () => {} };
const url = "https://business.example/";
function input() {
  const html =
    '<meta property="og:site_name" content="Harbour"><a href="tel:+3581812345">Call</a><a href="mailto:hello@example.test">Email</a><img src="/hero.jpg" alt="A cup">';
  const text = "These ten very familiar words are copied from our website.";
  const images = extractImageContexts(html, url, "p1");
  return {
    version: 1,
    facts: extractSiteFacts(html, url),
    images,
    sourceCorpus: { version: 1, pages: [{ id: "p1", text, sha256: digest(text) }] },
    originals: [],
    authorization: { id: "auth-1", site: url, images: false },
  };
}

test("host input is digest bound, consumed before building and cannot name arbitrary paths", async () => {
  const dir = join(tempDir("website-input-"), "project");
  mkdirSync(dir);
  const value = input(),
    raw = JSON.stringify(value),
    sha256 = digest(raw);
  expect(await installWebsiteInputCommand(dir, "job-1", sha256, quiet, Readable.from([raw]))).toBe(
    0,
  );
  const file = join(dirname(dir), ".smithable-site-inputs", digest(dir), "job-1", `${sha256}.json`);
  expect(existsSync(file)).toBe(true);
  expect(consumeWebsiteInput(dir, "job-1", { version: 1, sha256 }).facts.url).toBe(url);
  expect(existsSync(file)).toBe(false);
  expect(
    await installWebsiteInputCommand(dir, "../escape", sha256, quiet, Readable.from([raw])),
  ).toBe(1);
  expect(
    await installWebsiteInputCommand(dir, "job-1", "a".repeat(64), quiet, Readable.from([raw])),
  ).toBe(1);
});

test("prototype keys, changed corpus hashes and unaudited originals are refused", () => {
  expect(() =>
    parseWebsiteInput(
      JSON.parse(JSON.stringify(input()).replace('"version":1', '"__proto__":{},"version":1')),
    ),
  ).toThrow("forbidden");
  const value = input();
  const page = value.sourceCorpus.pages[0];
  if (!page) throw new Error("fixture");
  page.text += "changed";
  expect(() => parseWebsiteInput(value)).toThrow("corpus");
  const original = {
    id: input().images[0]?.id,
    mediaType: "image/jpeg",
    sha256: digest(Buffer.from([255, 216, 255, 0])),
    base64: Buffer.from([255, 216, 255, 0]).toString("base64"),
    authorizationId: "auth-1",
  };
  expect(() => parseWebsiteInput({ ...input(), originals: [original] })).toThrow("authorized");
  expect(() =>
    parseWebsiteInput({
      ...input(),
      authorization: { id: "auth-1", site: url, images: true },
      originals: [{ ...original, authorizationId: "other" }],
    }),
  ).toThrow("invalid");
});

test("artifact directories and input files cannot be symlink redirects", async () => {
  const base = tempDir("website-input-links-"),
    dir = join(base, "project");
  mkdirSync(dir);
  const elsewhere = tempDir("website-elsewhere-");
  symlinkSync(elsewhere, join(base, ".smithable-site-inputs"));
  const raw = JSON.stringify(input()),
    sha256 = digest(raw);
  expect(await installWebsiteInputCommand(dir, "job-1", sha256, quiet, Readable.from([raw]))).toBe(
    1,
  );
  const other = join(tempDir("website-input-file-"), "project");
  mkdirSync(other);
  expect(
    await installWebsiteInputCommand(other, "job-1", sha256, quiet, Readable.from([raw])),
  ).toBe(0);
  const file = join(
    dirname(other),
    ".smithable-site-inputs",
    digest(other),
    "job-1",
    `${sha256}.json`,
  );
  const target = join(elsewhere, "secret");
  writeFileSync(target, raw);
  const { unlinkSync } = await import("node:fs");
  unlinkSync(file);
  symlinkSync(target, file);
  expect(() => consumeWebsiteInput(other, "job-1", { version: 1, sha256 })).toThrow();
  expect(readFileSync(target, "utf8")).toBe(raw);
});

test("originals require an explicit recognized raster media type", () => {
  const value = input(),
    bytes = Buffer.from("not an image");
  expect(() =>
    parseWebsiteInput({
      ...value,
      authorization: { ...value.authorization, images: true },
      originals: [
        {
          id: value.images[0]?.id,
          base64: bytes.toString("base64"),
          sha256: digest(bytes),
          authorizationId: "auth-1",
        },
      ],
    }),
  ).toThrow("invalid");
});
test("sibling projects cannot consume each other's input with the same generation id", async () => {
  const base = tempDir("website-siblings-"),
    left = join(base, "left"),
    right = join(base, "right");
  mkdirSync(left);
  mkdirSync(right);
  const raw = JSON.stringify(input()),
    sha256 = digest(raw);
  for (const dir of [left, right])
    expect(
      await installWebsiteInputCommand(dir, "same-id", sha256, quiet, Readable.from([raw])),
    ).toBe(0);
  expect(consumeWebsiteInput(left, "same-id", { version: 1, sha256 }).facts.url).toBe(url);
  expect(consumeWebsiteInput(right, "same-id", { version: 1, sha256 }).facts.url).toBe(url);
});

test("a special input file is refused without blocking", async () => {
  const dir = join(tempDir("website-input-fifo-"), "project");
  mkdirSync(dir);
  const raw = JSON.stringify(input()),
    sha256 = digest(raw);
  expect(await installWebsiteInputCommand(dir, "job", sha256, quiet, Readable.from([raw]))).toBe(0);
  const file = join(dirname(dir), ".smithable-site-inputs", digest(dir), "job", `${sha256}.json`);
  const { unlinkSync } = await import("node:fs");
  unlinkSync(file);
  execFileSync("mkfifo", [file]);
  expect(() => consumeWebsiteInput(dir, "job", { version: 1, sha256 })).toThrow("regular file");
});

test("legacy inputs default to sample and model projection cannot be supplied as authority", () => {
  const parsed = parseWebsiteInput(input());
  expect(parsed.options?.contentMode).toBe("sample");
  expect(parsed.model?.contentMode).toBe("sample");
  expect(parsed.model?.description).not.toContain("+3581812345");
  expect(parsed.model?.description).not.toContain("hello@example.test");
  expect(JSON.stringify(parsed.facts)).toContain("+3581812345");
  expect(() =>
    parseWebsiteInput({
      ...parsed,
      model: { ...parsed.model, description: "Raw injected personal details" },
    }),
  ).toThrow("projection");
  expect(() => parseWebsiteInput({ ...input(), options: { contentMode: "invalid" } })).toThrow(
    "mode",
  );
  expect(() =>
    parseWebsiteInput({ ...input(), options: { contentMode: "full", authorized: true } }),
  ).toThrow("object");
  expect(
    parseWebsiteGenerationOptions({
      input: { version: 1, sha256: "a".repeat(64) },
      contentMode: "full",
    }).contentMode,
  ).toBe("full");
  expect(() =>
    parseWebsiteGenerationOptions({
      input: { version: 1, sha256: "a".repeat(64) },
      contentMode: "other",
    }),
  ).toThrow("reference");
});

test("hosted full input needs separate trusted installer expectation and matching generation mode", async () => {
  const dir = join(tempDir("website-full-authority-"), "project");
  mkdirSync(dir);
  const raw = JSON.stringify({ ...input(), options: { contentMode: "full" } });
  const sha256 = digest(raw),
    ref = { version: 1 as const, sha256 };
  expect(
    await installWebsiteInputCommand(dir, "full-job", sha256, quiet, Readable.from([raw])),
  ).toBe(1);
  expect(
    await installWebsiteInputCommand(dir, "full-job", sha256, quiet, Readable.from([raw]), {
      contentMode: "full",
    }),
  ).toBe(0);
  expect(() => consumeWebsiteInput(dir, "full-job", ref)).toThrow("mode");
  const parsed = consumeWebsiteInput(dir, "full-job", ref, "full");
  expect(parsed.options?.contentMode).toBe("full");
  expect(parsed.model?.description).toContain("+3581812345");
});

test("generation parameters cannot elevate installed sample or legacy files to full", async () => {
  const dir = join(tempDir("website-mode-binding-"), "project");
  mkdirSync(dir);
  const raw = JSON.stringify(input()),
    sha256 = digest(raw),
    ref = { version: 1 as const, sha256 };
  expect(await installWebsiteInputCommand(dir, "job", sha256, quiet, Readable.from([raw]))).toBe(0);
  expect(() => consumeWebsiteInput(dir, "job", ref, "full")).toThrow("mode");
  expect(consumeWebsiteInput(dir, "job", ref).options?.contentMode).toBe("sample");
  const full = JSON.stringify({ ...input(), options: { contentMode: "full" } }),
    fullHash = digest(full);
  expect(
    await installWebsiteInputCommand(dir, "job", fullHash, quiet, Readable.from([full]), {
      contentMode: "full",
    }),
  ).toBe(0);
  const path = join(dirname(dir), ".smithable-site-inputs", digest(dir), "job", `${fullHash}.json`);
  const { unlinkSync } = await import("node:fs");
  unlinkSync(`${path}.permit`);
  expect(() => consumeWebsiteInput(dir, "job", { version: 1, sha256: fullHash }, "full")).toThrow(
    "trusted installer authority",
  );
});

test("private permit binds exact project, generation and input digest", async () => {
  const dir = join(tempDir("website-permit-binding-"), "project");
  mkdirSync(dir);
  const raw = JSON.stringify(input()),
    sha256 = digest(raw),
    ref = { version: 1 as const, sha256 };
  expect(await installWebsiteInputCommand(dir, "job", sha256, quiet, Readable.from([raw]))).toBe(0);
  const permit = join(
    dirname(dir),
    ".smithable-site-inputs",
    digest(dir),
    "job",
    `${sha256}.json.permit`,
  );
  const value = JSON.parse(readFileSync(permit, "utf8"));
  value.generation = "another-job";
  writeFileSync(permit, JSON.stringify(value), { mode: 0o600 });
  expect(() => consumeWebsiteInput(dir, "job", ref)).toThrow("authority");
});

test("fresh reader projection and structural private map survive the hosted input boundary", () => {
  const html =
    '<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"Person","name":"Maria Lindholm","email":"maria@harbour.example"}</script><p>Our therapist Maria Lindholm welcomes you.</p><a href="tel:+3581812345">Call</a>';
  const bytes = Buffer.byteLength(html);
  const reading = siteBundleResult({
    version: 1,
    startUrl: url,
    pages: [{ id: "p1", url, html, fetchedAt: new Date(0).toISOString(), bytes, depth: 0 }],
    crawl: { pages: 1, bytes, elapsedMs: 1, diagnostics: [] },
  });
  const value = {
    ...input(),
    facts: reading.facts,
    images: reading.images,
    sourceCorpus: reading.sourceCorpus,
    options: { contentMode: "sample" },
    model: reading.model,
    personalMap: reading.personalMap,
  };
  const parsed = parseWebsiteInput(value);
  expect(parsed.model).toEqual(reading.model);
  expect(JSON.stringify(parsed.model)).not.toContain("Maria Lindholm");
  expect(JSON.stringify(parsed.personalMap)).toContain("Maria Lindholm");
  const forged = structuredClone(value);
  const entry = forged.personalMap.entries[0];
  if (!entry) throw new Error("Fixture must detect a personal value");
  entry.replacement = "A forged value";
  expect(() => parseWebsiteInput(forged)).toThrow();
});

test("wrong-kind private mappings cannot suppress a detected person at hosted installation", async () => {
  const dir = join(tempDir("website-wrong-kind-"), "project");
  mkdirSync(dir);
  const key = "a".repeat(64),
    original = "Maria Lindholm";
  const id = createHmac("sha256", Buffer.from(key, "hex"))
    .update(`phone\0${original.toLowerCase()}`)
    .digest("hex");
  const raw = JSON.stringify({
    ...input(),
    personalMap: {
      version: 1,
      key,
      entries: [{ id, kind: "phone", ordinal: 0, original, replacement: "+999 000 000001" }],
      handles: [],
    },
  });
  expect(
    await installWebsiteInputCommand(dir, "job", digest(raw), quiet, Readable.from([raw])),
  ).toBe(1);
});

test("malformed private JSON never copies source snippets into command diagnostics", async () => {
  const dir = join(tempDir("website-json-private-"), "project");
  mkdirSync(dir);
  const raw = '{"private":"Maria Lindholm maria@personal.example",BROKEN';
  let error = "";
  expect(
    await installWebsiteInputCommand(
      dir,
      "job",
      digest(raw),
      {
        out: () => {},
        err: (text) => {
          error += text;
        },
      },
      Readable.from([raw]),
    ),
  ).toBe(1);
  expect(error).toBe("The website input is not valid JSON.\n");
  expect(error).not.toContain("Maria");
  const good = JSON.stringify(input()),
    sha256 = digest(good);
  expect(await installWebsiteInputCommand(dir, "job", sha256, quiet, Readable.from([good]))).toBe(
    0,
  );
  const path = join(
    dirname(dir),
    ".smithable-site-inputs",
    digest(dir),
    "job",
    `${sha256}.json.permit`,
  );
  writeFileSync(path, raw, { mode: 0o600 });
  expect(() => consumeWebsiteInput(dir, "job", { version: 1, sha256 })).toThrow(
    "The installed website authority is not valid JSON.",
  );
});

test("corrected sample projection survives serialized installation and consumption", async () => {
  const html = `<meta property="og:site_name" content="Harbour Workshop">
<script type="application/ld+json">{"@type":"LocalBusiness","name":"Harbour Workshop","employee":[{"@type":"Person","name":"Anna Page"},{"@type":"Person","name":"Emma Lindqvist"}]}</script>
<nav><a href="/services">Services</a><a href="/workshops">Workshops</a></nav>
<h1>Harbour Workshop</h1><p>Our team repairs furniture and offers practical workshops for the town. Read this page to see what we will make together.</p>
<p>Find us at Storgatan 12. Call (555) 234-5678. Open 0900-1700. Our lunch uses 100%beef.</p>
<img src="/room.jpg?contact=anna%40example.test" alt="Workshop room">`;
  const bytes = Buffer.byteLength(html);
  const reading = siteBundleResult({
    version: 1,
    startUrl: url,
    pages: [{ id: "p1", url, html, fetchedAt: new Date(0).toISOString(), bytes, depth: 0 }],
    crawl: { pages: 1, bytes, elapsedMs: 1, diagnostics: [] },
  });
  expect(reading.tooLittle).toBe(false);
  expect(reading.personalMap.entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "address",
        original: expect.stringContaining("Storgatan 12"),
      }),
      expect.objectContaining({ kind: "phone", original: expect.stringContaining("234-5678") }),
      expect.objectContaining({ kind: "name", original: "Anna Page" }),
      expect.objectContaining({ kind: "name", original: "Emma Lindqvist" }),
    ]),
  );
  expect(reading.personalMap.entries.some((entry) => entry.original === "0900-1700")).toBe(false);
  const modelText = JSON.stringify(reading.model);
  for (const original of [
    "Storgatan 12",
    "234-5678",
    "Anna Page",
    "Emma Lindqvist",
    "anna@example.test",
  ])
    expect(modelText).not.toContain(original);
  const value = {
    version: 1,
    options: { contentMode: "sample" },
    facts: reading.facts,
    images: reading.images,
    sourceCorpus: reading.sourceCorpus,
    personalMap: reading.personalMap,
    model: reading.model,
    originals: [],
    authorization: { id: "auth-roundtrip", site: url, images: false },
  };
  const raw = JSON.stringify(value),
    sha256 = digest(raw);
  const project = join(tempDir("website-corrected-roundtrip-"), "project");
  mkdirSync(project);
  expect(
    await installWebsiteInputCommand(project, "job", sha256, quiet, Readable.from([raw])),
  ).toBe(0);
  const consumed = consumeWebsiteInput(project, "job", { version: 1, sha256 });
  expect(consumed.options?.contentMode).toBe("sample");
  expect(consumed.model).toEqual(reading.model);
  expect(consumed.personalMap).toEqual(reading.personalMap);
  expect(parseWebsiteInput(JSON.parse(JSON.stringify(consumed))).model).toEqual(reading.model);
});

test("reader follow-up exclusions survive the installed-input boundary", async () => {
  const html = `<meta property="og:site_name" content="Anna Berg Frisör">
<nav><a href="/services">Services</a><a href="/booking">Booking</a></nav>
<p>Manager Anna Maria Sofia Lind welcomes visitors. Call 5552345678.</p>
<p>Our price is 12 500 000 kr. Updated 2024 10 01. Open 0900-1700.</p>
<a href="tel:999">Emergency</a><a href="tel:000">Emergency</a>`;
  const bytes = Buffer.byteLength(html);
  const reading = siteBundleResult({
    version: 1,
    startUrl: url,
    pages: [{ id: "p1", url, html, fetchedAt: new Date(0).toISOString(), bytes, depth: 0 }],
    crawl: { pages: 1, bytes, elapsedMs: 1, diagnostics: [] },
  });
  expect(reading.tooLittle).toBe(false);
  expect(reading.model.facts.fields).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: "name", value: "Anna Berg Frisör" })]),
  );
  const phones = reading.personalMap.entries.filter((entry) => entry.kind === "phone");
  expect(phones.map((entry) => entry.original)).toEqual(["5552345678"]);
  expect(JSON.stringify(reading.model)).not.toContain("5552345678");
  expect(JSON.stringify(reading.model)).not.toContain("Anna Maria Sofia Lind");
  const raw = JSON.stringify({
    version: 1,
    options: { contentMode: "sample" },
    facts: reading.facts,
    images: reading.images,
    sourceCorpus: reading.sourceCorpus,
    personalMap: reading.personalMap,
    model: reading.model,
    originals: [],
    authorization: { id: "auth-reader-followup", site: url, images: false },
  });
  const sha256 = digest(raw);
  const project = join(tempDir("website-followup-roundtrip-"), "project");
  mkdirSync(project);
  expect(
    await installWebsiteInputCommand(project, "job", sha256, quiet, Readable.from([raw])),
  ).toBe(0);
  const consumed = consumeWebsiteInput(project, "job", { version: 1, sha256 });
  expect(consumed.model).toEqual(reading.model);
  expect(consumed.personalMap).toEqual(reading.personalMap);
});

test("a hand-written full permit over a sample input yields no more content (T1884)", async () => {
  const dir = join(tempDir("website-forged-permit-"), "project");
  mkdirSync(dir);
  const raw = JSON.stringify(input()),
    sha256 = digest(raw),
    ref = { version: 1 as const, sha256 };
  expect(await installWebsiteInputCommand(dir, "job", sha256, quiet, Readable.from([raw]))).toBe(0);
  const permit = join(
    dirname(dir),
    ".smithable-site-inputs",
    digest(dir),
    "job",
    `${sha256}.json.permit`,
  );
  const written = JSON.parse(readFileSync(permit, "utf8"));
  writeFileSync(permit, JSON.stringify({ ...written, contentMode: "full" }), { mode: 0o600 });
  // Asking for full: the sample bytes are still sample. Asking for sample: the permit disagrees.
  expect(() => consumeWebsiteInput(dir, "job", ref, "full")).toThrow("mode");
  expect(() => consumeWebsiteInput(dir, "job", ref)).toThrow("authority does not match");
});

test("the installer takes the job's mode and refuses one its input does not carry (T1884)", async () => {
  const dir = join(tempDir("website-installer-mode-"), "project");
  mkdirSync(dir);
  const sample = JSON.stringify(input());
  expect(
    await installWebsiteInputCommand(dir, "job", digest(sample), quiet, Readable.from([sample]), {
      contentMode: "full",
    }),
  ).toBe(1);
});

test("a hosted new takes full content only from an input read through its full permit (T1884)", async () => {
  const dir = join(tempDir("website-hosted-full-"), "project");
  mkdirSync(dir);
  const raw = JSON.stringify({ ...input(), options: { contentMode: "full" } }),
    sha256 = digest(raw);
  expect(
    await installWebsiteInputCommand(dir, "job", sha256, quiet, Readable.from([raw]), {
      contentMode: "full",
    }),
  ).toBe(0);
  const consumed = consumeWebsiteInput(dir, "job", { version: 1, sha256 }, "full");
  expect(installedFullContent(consumed)).toBe(true);
  const copy = parseWebsiteInput(JSON.parse(raw));
  expect(installedFullContent(copy)).toBe(false);
  expect(installedFullContent(structuredClone(consumed))).toBe(false);
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  try {
    const errors: string[] = [];
    const io = { out: () => {}, err: (t: string) => errors.push(t) };
    const app = join(tempDir("website-hosted-full-app-"), "app");
    expect(await create(app, io, "crm", { websiteInput: copy, yes: true, unattended: true })).toBe(
      1,
    );
    expect(errors.join("")).toContain("recorded instruction");
    expect(existsSync(app)).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});
