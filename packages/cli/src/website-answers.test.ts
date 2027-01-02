import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import type { Provider } from "@smithable/ai";
import { beforeEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { siteBundleResult } from "./site-bundle.js";
import { readSite } from "./site-fetch.js";
import { STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { mayKeep, SavedAnswerMiss, savedAnswers } from "./website-answers.js";
import { websitePrivateProviders } from "./website-providers.js";

const SITE = "https://harbour-barbers.example.org/";
const html =
  '<script type="application/ld+json">{"@type":"LocalBusiness","name":"Harbour","employee":{"@type":"Person","name":"Torvald Lindgren"}}</script><h1>Harbour</h1><p>Owner Torvald Lindgren welcomes visitors.</p><a href="tel:+3581812345">Call</a><a href="mailto:torvald@harbour-barbers.example.org">Email</a>';
const bytes = Buffer.byteLength(html);
const { personalMap } = siteBundleResult({
  version: 1,
  startUrl: SITE,
  pages: [{ id: "p1", url: SITE, html, fetchedAt: "2026-12-30T00:00:00.000Z", bytes, depth: 0 }],
  crawl: { pages: 1, bytes, elapsedMs: 0, diagnostics: [] },
});

let cache = "";
beforeEach(() => {
  cache = tempDir("website-answers-");
  vi.stubEnv("XDG_CACHE_HOME", cache);
});

test("only an answer with nothing to reach anyone by, and no credential, is kept", () => {
  expect(personalMap.entries.map((entry) => entry.original)).toContain("Torvald Lindgren");
  const sample = personalMap.entries.find((entry) => entry.kind === "email")?.replacement;
  for (const text of [
    "A quiet barber shop, open 09.00-17.00 since 2026-12-30.",
    `Write to ${sample} or see https://source.invalid/ref/1.`,
    '{"price": 25, "minutes": 30}',
  ])
    expect(mayKeep(text, personalMap, SITE), text).toBe(true);
  for (const text of [
    "Ask Torvald Lindgren.",
    "torvald@harbour-barbers.example.org",
    "See harbour-barbers.example.org today",
    "Write to someone@company.fi",
    "See https://company.fi/about",
    "Call +358 40 765 4321",
    "tel:12345",
    `sk-${"a1".repeat(20)}`,
    `password=${"z".repeat(12)}`,
    "-----BEGIN PRIVATE KEY-----",
  ])
    expect(mayKeep(text, personalMap, SITE), text).toBe(false);
});

test("a draft that carries a starter's own made-up contacts over is kept, another number is not", () => {
  // With nothing held from a site: the made-up one here shares a word with a starter.
  for (const [name, files] of Object.entries(STARTERS))
    expect(
      mayKeep(JSON.stringify(files), { ...personalMap, entries: [], handles: [] }, SITE),
      name,
    ).toBe(true);
  for (const text of ["+358 18 123 456", "mailto:hello@stillwater.example", "+358 18 123 456."])
    expect(mayKeep(text, personalMap, SITE), text).toBe(true);
  for (const text of [
    "+358 18 123 4567",
    "+358 18 123 456 78",
    "+358 18 123 457",
    "mailto:torvald@stillwater.example",
  ])
    expect(mayKeep(text, personalMap, SITE), text).toBe(false);
});

/** A provider that answers each request in turn with the next of `answers`. */
function provider(answers: string[], asked: string[] = []): Provider {
  return {
    name: "fake",
    tier: "frontier",
    location: "eu",
    complete: async (request) => {
      asked.push(request.user);
      return { text: answers.shift() ?? "{}", model: "fake", inputTokens: 1, outputTokens: 1 };
    },
  };
}

const open = (dir: string, retry: boolean) => {
  const saved = savedAnswers({ site: SITE, dir, retry, day: "2026-12-30", tell: () => {} });
  if (!saved) throw new Error("no store");
  return saved;
};

test("a run with a repair is replayed in its order, through the same boundary, with no call", async () => {
  const dir = tempDir("website-answers-app-");
  const first = open(dir, false);
  const [save] = websitePrivateProviders(
    [provider(['{"note":"first"}', '{"note":"again"}', '{"note":"repaired"}'])],
    personalMap,
    false,
    first,
  );
  const request = { system: "draft", user: "A shop of Torvald Lindgren.", schema: {} };
  const repair = { ...request, user: "Repair it.", repair: true };
  for (const asked of [request, request, repair]) await save?.complete(asked);

  const asked: string[] = [];
  const again = open(dir, true);
  expect(again.personalKey).toBe(first.personalKey);
  const [replay] = websitePrivateProviders([provider([], asked)], personalMap, false, again);
  for (const [ask, note] of [
    [request, "first"],
    [request, "again"],
    [repair, "repaired"],
  ] as const) {
    const answer = await replay?.complete(ask);
    expect(answer).toMatchObject({ text: `{"note":"${note}"}`, cached: true });
  }
  // A third time the same request was not asked: a miss, and it stays.
  await expect(replay?.complete(request)).rejects.toThrow(SavedAnswerMiss);
  await expect(replay?.complete(repair)).rejects.toThrow("changed input or settings");
  expect(again.failure()).toBeInstanceOf(SavedAnswerMiss);
  expect(asked).toEqual([]);
});

test("a draft is replayed only for the drafting model that made it (T7316)", async () => {
  const dir = tempDir("website-answers-app-");
  const draft = { system: "draft", user: "A barber's shop.", schema: {}, draft: true };
  const by = (model: string, retry: boolean) =>
    websitePrivateProviders(
      [{ ...provider(['{"note":"drafted"}']), model: "small", drafting: { model } }],
      personalMap,
      false,
      open(dir, retry),
    )[0];
  await by("large", false)?.complete(draft);
  await expect(by("large", true)?.complete(draft)).resolves.toMatchObject({ cached: true });
  await expect(by("other", true)?.complete(draft)).rejects.toThrow(SavedAnswerMiss);
});

test("an answer that may not be kept leaves the retry a miss, and no request is on disk", async () => {
  const dir = tempDir("website-answers-app-");
  const saving = open(dir, false);
  const [save] = websitePrivateProviders(
    [provider(['{"note":"kept"}', '{"note":"write to someone@company.fi"}'])],
    personalMap,
    false,
    saving,
  );
  await save?.complete({ system: "one", user: "A secret request.", schema: {} });
  await save?.complete({ system: "two", user: "Another.", schema: {} });
  const root = join(cache, "smithable", "website-answers");
  const written = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== "secret")
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
  expect(written).toHaveLength(2);
  expect(written.join("")).not.toMatch(/company\.fi|secret request/);
  // No retry could get past that answer, so none is offered and nothing stays.
  expect(saving.kept()).toBeUndefined();
  expect(readdirSync(root)).toEqual(["secret"]);
});

test("a failed call takes the retry away only where it was never made again", async () => {
  for (const again of [true, false]) {
    const saving = open(tempDir("website-answers-app-"), false);
    const answers = provider(['{"note":"one"}']);
    let calls = 0;
    const [save] = websitePrivateProviders(
      [
        {
          ...answers,
          complete: async (request) => {
            if (++calls === 1) throw new Error("busy");
            return answers.complete(request);
          },
        },
      ],
      personalMap,
      false,
      saving,
    );
    const request = { system: "draft", user: "A shop.", schema: {} };
    await expect(save?.complete(request)).rejects.toThrow("could not finish");
    await save?.complete(again ? request : { ...request, user: "Another." });
    expect(saving.kept() !== undefined).toBe(again);
  }
});

test("a folder that is a link is not used: a run goes on unsaved, a retry is a miss", () => {
  const elsewhere = tempDir("website-answers-elsewhere-");
  mkdirSync(join(cache, "smithable"));
  symlinkSync(elsewhere, join(cache, "smithable", "website-answers"));
  const told: string[] = [];
  const dir = tempDir("website-answers-app-");
  const options = { site: SITE, dir, day: "2026-12-30", tell: (line: string) => told.push(line) };
  expect(savedAnswers({ ...options, retry: false })).toBeUndefined();
  expect(told.join("")).toContain("cannot be saved here");
  expect(() => savedAnswers({ ...options, retry: true })).toThrow("none saved");
  expect(readdirSync(elsewhere)).toEqual([]);
});

test("the reader builds its private map with the key it is given (T3985)", async () => {
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(
      request.url === "/robots.txt"
        ? "User-agent: *\nAllow: /"
        : '<a href="mailto:torvald@harbour.example">Email</a>',
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("fixture server");
    const personalKey = "ab".repeat(32);
    const site = await readSite(`http://127.0.0.1:${address.port}/`, {
      refuse: () => false,
      ports: [address.port],
      personalKey,
    });
    expect(site.reading.personalMap.key).toBe(personalKey);
  } finally {
    await new Promise((done) => server.close(done));
  }
});

/** A kept run of `dir`, begun `age` ago. */
async function keptRun(dir: string, age = 0): Promise<string> {
  const now = () => Date.now() - age;
  const saving = savedAnswers({
    site: SITE,
    dir,
    retry: false,
    day: "2026-12-30",
    tell: () => {},
    now,
  });
  if (!saving) throw new Error("no store");
  const [save] = websitePrivateProviders(
    [provider(['{"note":"kept"}'])],
    personalMap,
    false,
    saving,
  );
  await save?.complete({ system: "draft", user: "A shop.", schema: {} });
  const folder = saving.kept();
  if (!folder) throw new Error("nothing kept");
  return folder;
}

const PAST = 25 * 60 * 60 * 1000;

test("any command deletes a run past its 24 hours, and no other", async () => {
  const root = join(cache, "smithable", "website-answers");
  const fresh = await keptRun(tempDir("website-answers-app-"));
  // Begun a day ago; made by hand, since opening another run would delete it.
  const old = join(root, "0".repeat(64));
  mkdirSync(old);
  writeFileSync(join(old, "run.json"), JSON.stringify({ createdAt: Date.now() - PAST }), {
    mode: 0o600,
  });
  const halfWritten = join(root, "1".repeat(64));
  mkdirSync(halfWritten);
  utimesSync(halfWritten, new Date(Date.now() - PAST), new Date(Date.now() - PAST));

  expect(await run(["starters"], captureIo())).toBe(0);
  expect(existsSync(old)).toBe(false);
  expect(existsSync(halfWritten)).toBe(false);
  expect(existsSync(join(fresh, "run.json"))).toBe(true);
  expect(existsSync(join(root, "secret"))).toBe(true);
});

test("a command makes no cache folder, and deletes nothing through a link", async () => {
  expect(await run(["starters"], captureIo())).toBe(0);
  expect(readdirSync(cache)).toEqual([]);

  const elsewhere = tempDir("website-answers-elsewhere-");
  mkdirSync(join(elsewhere, "mine"));
  utimesSync(join(elsewhere, "mine"), new Date(0), new Date(0));
  mkdirSync(join(cache, "smithable"));
  symlinkSync(elsewhere, join(cache, "smithable", "website-answers"));
  expect(await run(["starters"], captureIo())).toBe(0);
  expect(readdirSync(elsewhere)).toEqual(["mine"]);
});

test("a retry of an expired run still says that it expired", async () => {
  const dir = tempDir("website-answers-app-");
  const folder = await keptRun(dir, PAST);
  const io = captureIo();
  expect(await run(["new", dir, "--from", SITE, "--retry-saved", "--yes"], io)).toBe(1);
  expect(io.stderr).toContain("expired");
  expect(existsSync(folder)).toBe(false);
});
