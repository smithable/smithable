// A website build that stopped is run again from its saved answers, with no model call (T3985).
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { create } from "./new.js";
import { tempDir } from "./test-dir.js";

const EMAIL = "hello@harbour-barbers.example";
const state = vi.hoisted(() => ({
  calls: 0,
  codeContact: "",
  model: "fake-1",
  extra: "",
}));

// The site is read from pages made here; the map is built by the reader's own code and key.
vi.mock("./site-fetch.js", () => ({
  readSite: async (url: string, options: { personalKey?: string }) => {
    const { siteBundleResult } = await import("./site-bundle.js");
    const html = `<meta property="og:site_name" content="Harbour Barbers"><h1>Harbour Barbers</h1><nav><a href="/">Haircuts</a><a href="/">Beards</a></nav><a href="tel:+3581812345">Call</a><a href="mailto:${EMAIL}">Email</a><h2>Services</h2><h3>Haircut</h3>${state.extra}`;
    const bytes = Buffer.byteLength(html);
    const page = { id: "p1", url, html, fetchedAt: "2026-12-30T00:00:00.000Z", bytes, depth: 0 };
    const bundle = {
      version: 1 as const,
      startUrl: url,
      pages: [page],
      crawl: { pages: 1, bytes, elapsedMs: 0, diagnostics: [] },
    };
    const reading = siteBundleResult(bundle, { personalKey: options.personalKey });
    return { bundle, reading, originals: [] };
  },
}));
vi.mock("./ask.js", async (original) => ({
  ...(await original<object>()),
  providersFor: () => [
    {
      name: "fake",
      tier: "frontier",
      location: "eu",
      model: state.model,
      price: { input: 0, output: 0 },
      complete: async (request: { system: string }) => {
        state.calls++;
        return {
          text: JSON.stringify({ note: `An answer to ${request.system}` }),
          model: state.model,
          inputTokens: 10,
          outputTokens: 5,
        };
      },
    },
  ],
}));
vi.mock("@smithable/ai", async (original) => {
  type Asked = { providers: import("@smithable/ai").Provider[]; description: string };
  const ask = async (options: Asked, system: string) =>
    options.providers[0]?.complete({ system, user: options.description, schema: {} });
  return {
    ...(await original<object>()),
    clarifyProject: async (options: Asked) => {
      await ask(options, "clarify").catch(() => undefined);
      return { starter: "barbers", questions: [], usage: [] };
    },
    draftProject: async (options: Asked & { starter: Record<string, string> }) => {
      await ask(options, "draft");
      return { kind: "draft", files: { ...options.starter }, assumptions: [], usage: [] };
    },
    // As the real one does, a failed call leaves the app without records: the miss must still stop.
    draftSamples: async (options: Asked & { today?: string }) => {
      await ask({ ...options, description: `${options.today}` }, "samples").catch(() => undefined);
      return { samples: {}, usage: [] };
    },
  };
});
vi.mock("./io.js", async (original) => {
  const real = await original<typeof import("./io.js")>();
  return {
    ...real,
    exec: (...options: Parameters<typeof real.exec>) =>
      options[1].join(" ") === "exec tsx src/db/seed.ts" ? 0 : real.exec(...options),
  };
});
vi.mock("./generate.js", async (original) => ({
  ...(await original<object>()),
  // Writes no packages: the app is a file, with the site's address where the test wants a stop.
  generate: async (dir: string) => {
    const { mkdirSync } = await import("node:fs");
    writeFileSync(join(dir, "package.json"), '{"name":"fixture"}');
    if (state.codeContact) {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "src/contact.ts"), `export const mail = "${state.codeContact}";\n`);
    }
    return 0;
  },
}));

const url = "https://harbour-barbers.example.org/";

let cache = "";
beforeEach(() => {
  cache = tempDir("website-retry-cache-");
  vi.stubEnv("XDG_CACHE_HOME", cache);
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  Object.assign(state, { calls: 0, codeContact: "", model: "fake-1", extra: "" });
});

const store = () => join(cache, "smithable", "website-answers");
const runs = () =>
  existsSync(store())
    ? readdirSync(store(), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(store(), entry.name))
    : [];
const files = () => runs().flatMap((run) => readdirSync(run).map((file) => join(run, file)));

async function make(dir: string, more: { retrySaved?: boolean; noSavedAnswers?: boolean } = {}) {
  const said: string[] = [];
  const before = state.calls;
  const code = await create(
    dir,
    { out: (text) => said.push(text), err: (text) => said.push(text) },
    undefined,
    { from: url, yes: true, admin: "owner@example.test", pictureData: false, ...more },
  );
  return { code, said: said.join(""), calls: state.calls - before };
}

/** A first run that paid for its calls and then stopped at the build's last check. */
async function stopped() {
  const dir = join(tempDir("website-retry-"), "app");
  state.codeContact = EMAIL;
  const first = await make(dir);
  state.codeContact = "";
  expect(first.code, first.said).toBe(1);
  expect(first.calls).toBeGreaterThanOrEqual(2);
  return { dir, first };
}

test("a stopped build is run again from its saved answers with no model call, which then go", async () => {
  const { dir, first } = await stopped();
  expect(first.said).toContain("--retry-saved");
  // Kept: answers and the run's own facts, in files of this user's alone, with nothing of the site.
  expect(files().length).toBe(first.calls + 1);
  for (const file of files()) {
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8")).not.toMatch(/harbour|hello@|3581812345|example\.org/i);
  }
  for (const folder of [store(), ...runs()]) expect(statSync(folder).mode & 0o777).toBe(0o700);

  const retry = await make(dir, { retrySaved: true });
  expect(retry.code, retry.said).toBe(0);
  expect(retry.calls).toBe(0);
  expect(existsSync(join(dir, "smithable.yml"))).toBe(true);
  expect(runs()).toEqual([]);
}, 120_000);

test("a retry stops with no call where the saved answers are not for this run or were altered", async () => {
  const refused = async (dir: string, why: string) => {
    const retry = await make(dir, { retrySaved: true });
    expect(retry.code, retry.said).toBe(1);
    expect(retry.calls, why).toBe(0);
    expect(retry.said).toContain(`do not cover this run (${why})`);
    expect(retry.said).not.toMatch(/harbour-barbers|3581812345|An answer to/i);
    expect(existsSync(join(dir, "smithable.yml"))).toBe(false);
  };
  const { dir } = await stopped();

  // A new entry in the menu is part of what the model is told.
  state.extra = "<nav><a href=\"/\">Colouring</a></nav>";
  await refused(dir, "changed input or settings");
  state.extra = "";
  state.model = "fake-2";
  await refused(dir, "changed input or settings");
  state.model = "fake-1";
  await refused(join(tempDir("website-retry-other-"), "app"), "none saved");

  const entries = files().filter((file) => !file.endsWith("run.json"));
  const whole = entries.map((file) => readFileSync(file, "utf8"));
  for (const file of entries)
    writeFileSync(file, readFileSync(file, "utf8").replace("An answer", "Another"));
  await refused(dir, "damaged entry");
  for (const file of entries) writeFileSync(file, "{");
  await refused(dir, "damaged entry");
  for (const [at, file] of entries.entries()) writeFileSync(file, whole[at] as string);

  const record = files().find((file) => file.endsWith("run.json")) as string;
  const made = readFileSync(record, "utf8");
  writeFileSync(record, made.replace(/"createdAt":\d+/, `"createdAt":${Date.now()}`));
  await refused(dir, "damaged entry");
  writeFileSync(record, made);

  const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 60 * 60 * 1000);
  await refused(dir, "expired");
  later.mockRestore();
  expect(runs()).toEqual([]);
}, 240_000);

test("a run without the flag reads nothing saved, and --no-saved-answers keeps nothing", async () => {
  const { dir, first } = await stopped();
  state.codeContact = EMAIL;
  const again = await make(dir);
  expect(again.calls).toBe(first.calls);
  expect(files().length).toBe(first.calls + 1);

  rmSync(store(), { recursive: true });
  const off = await make(dir, { noSavedAnswers: true });
  expect(off.code).toBe(1);
  expect(off.said).not.toContain("--retry-saved");
  expect(existsSync(store())).toBe(false);
}, 240_000);
