// T3983: the engine's own "show" is told from an inserted one, occurrence by occurrence.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import { expect, test } from "vitest";
import { cardFiles } from "./card.js";
import { extractImageContexts } from "./image-context.js";
import { engineRecord } from "./maintenance.js";
import { extractSiteFacts } from "./site-facts.js";
import { projectSitePersonal } from "./site-personal.js";
import { sitePersonalReplacer } from "./site-personal-replace.js";
import type { SitePersonalKind } from "./site-personal-types.js";
import { tempDir } from "./test-dir.js";
import { loadSpec } from "./validate.js";
import {
  draftedIdentityProblem,
  prepareWebsiteContext,
  replaceWebsitePersonalArtifacts,
  replaceWebsitePersonalFiles,
} from "./website-generation.js";
import { digest, parseWebsiteInput } from "./website-input.js";
import { wordProbe } from "./website-probe.js";

const io = { out: () => {}, err: () => {} };
const address = "https://business.example/";

/** A site with a person whose names are words the engine writes itself; its mail address after a "|". */
async function held(who = "Close Show") {
  const [person, mail = "a@example.test"] = who.split("|");
  const html = `<meta property="og:site_name" content="Jane Doe"><script type="application/ld+json">[{"@type":"Person","name":"${person}"},{"@type":"LocalBusiness","name":"Jane Doe","url":"${address}","telephone":"+3581812345","email":"${mail}"}]</script><a href="tel:+3581812345">Call</a><a href="mailto:${mail}">Mail</a>`;
  const value = {
    version: 1 as const,
    facts: extractSiteFacts(html, address),
    images: extractImageContexts(html, address, "p1"),
    sourceCorpus: {
      version: 1 as const,
      pages: [{ id: "p1", text: "Some words", sha256: digest("Some words") }],
    },
    originals: [],
    authorization: { id: "auth", site: address, images: false },
  };
  const personalMap = projectSitePersonal({
    ...value,
    pages: [{ id: "p1", url: address, html }],
  }).personalMap;
  const context = await prepareWebsiteContext(
    parseWebsiteInput({ ...value, personalMap }),
    false,
    [],
    () => {},
  );
  for (const original of [person, mail])
    expect(context.personalMap.entries.some((e) => e.original === original)).toBe(true);
  return context;
}

type Plain = Record<"app" | "field" | "choice" | "page" | "description", string>;
const plain: Plain = {
  app: "Shop",
  field: "note",
  choice: "open",
  page: "services",
  description: "A shop.",
};

function sources(change: Partial<Plain>): Record<string, string> {
  const v = { ...plain, ...change };
  return {
    "smithable.yml": `smithable: 0.1
app: { name: ${v.app}, description: ${v.description} }
models:
  Service:
    fields: { name: string!, ${v.field}: string, state: ${v.choice} | closed }
actions:
  finish: { on: Service, set: { state: closed } }
pages:
  ${v.page}: { crud: Service }
`,
    "smithable.auth.yml": `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
admins: [boss@example.com]
assistant:
  for: signed-in
`,
  };
}

/** The compiled app, checked as a website's build checks it; `added` changes one file by hand. */
async function built(
  change: Partial<Plain>,
  added?: { file: string; text: string; for?: string },
  person?: string,
) {
  const context = await held(person);
  const dir = tempDir("website-spans-");
  mkdirSync(join(dir, "public"));
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  for (const [file, text] of Object.entries(replaceWebsitePersonalFiles(sources(change), context)))
    write(file, text);
  const { ir, auth, content, ux } = loadSpec(dir, io);
  if (!ir || !auth) throw new Error("fixture spec invalid");
  for (const file of generateApp(ir, {
    ...engineRecord,
    auth,
    cardFiles: cardFiles(dir, content ?? {}),
    ...(content ? { content } : {}),
    ...(ux ? { ux } : {}),
  }))
    write(file.path, file.content);
  // Ask's server file is where this first stopped.
  expect(readFileSync(join(dir, "src/generated/ask.server.ts"), "utf8")).toMatch(/\bshow\b/i);
  if (added) {
    const now = readFileSync(join(dir, added.file), "utf8");
    if (added.for) expect(now).toContain(added.for);
    write(added.file, added.for ? now.replace(added.for, added.text) : now + added.text);
  }
  return () => replaceWebsitePersonalArtifacts(dir, context, true);
}

test("the draft and build agree on the site name and website metadata (T4334)", async () => {
  const context = await held("Torvald Lindgren");
  const change = { app: "Jane Doe" };
  const draft = replaceWebsitePersonalFiles(sources(change), context);
  expect(draft["smithable.yml"]).toContain("name: Jane Doe");
  expect(draft["smithable.website.json"]).toBeDefined();
  expect(draftedIdentityProblem(draft, context)).toBeUndefined();
  expect(await built(change, undefined, "Torvald Lindgren")).not.toThrow();

  const named = { ...change, field: "torvald" };
  const unsafe = replaceWebsitePersonalFiles(sources(named), context);
  expect(draftedIdentityProblem(unsafe, context)).toMatch(/^The drafted app names/);
  expect(await built(named, undefined, "Torvald Lindgren")).toThrow("source contact details");

  // Unreadable metadata is a build error, never a diagnosis about the draft's names.
  unsafe["smithable.website.json"] = '{"sampleFields":false}';
  expect(draftedIdentityProblem(unsafe, context)).toBeUndefined();
  expect(
    await built(
      change,
      { file: "smithable.website.json", text: '"sampleFields": false', for: '"sampleFields": []' },
      "Torvald Lindgren",
    ),
  ).toThrow("sample metadata");
});

test("the engine's own words pass where the app's copy holds one inside another word", async () => {
  expect(await built({})).not.toThrow();
  expect(await built({ description: "A shop with a showroom." })).not.toThrow();
  const context = await held();
  expect(
    draftedIdentityProblem(sources({ description: "A shop with a showroom." }), context),
  ).toBeUndefined();
});

test("an inserted word of the name, a full name, an address and a changed file still stop", async () => {
  const copy = "A shop with a showroom.";
  for (const change of [
    { field: "show" },
    { choice: "show" },
    { page: "show" },
    { field: "close" },
  ])
    expect(await built({ description: copy, ...change }), JSON.stringify(change)).toThrow(
      "source contact details",
    );
  for (const text of [
    '\nexport const who = "Close Show";\n',
    '\nexport const who = "Show";\n',
    '\nexport const at = "a@example.test";\n',
  ])
    expect(await built({ description: copy }, { file: "src/router.tsx", text }), text).toThrow(
      "source contact details",
    );
  const context = await held();
  expect(draftedIdentityProblem(sources({ description: copy, field: "show" }), context)).toContain(
    "names a kind of record",
  );
});

test("a probe proves nothing where it cannot give back what it swapped", () => {
  const probe = wordProbe(["Close", "Show", "Jo"], { a: "Showroom", b: ["close"] });
  if (!probe) throw new Error("no probe");
  const swapped = probe.copy({ Showroom: ["close", "SHOW it", 3, null] });
  expect(JSON.stringify(swapped).toLowerCase()).not.toMatch(/show|close/);
  expect(probe.restore(JSON.stringify(swapped))).toBe(
    JSON.stringify({ Showroom: ["close", "SHOW it", 3, null] }),
  );
  // An accent cannot come back, so such output never equals the other pass's.
  expect(probe.restore(probe.copy("Shów"))).not.toBe("Shów");
  // A value of an unknown kind could hide a word.
  expect(() => probe.copy({ at: new Date(0) })).toThrow();
  // A word only a Map or a Set holds is found, swapped and never called proven.
  const inside = { a: "showroom", b: new Map([["k", new Set(["close"])]]) };
  const deep = wordProbe(["Close", "Show"], inside);
  if (!deep) throw new Error("no probe");
  const copied = deep.copy(inside);
  expect([...(copied.b.get("k") as Set<string>)]).not.toContain("close");
  expect(deep.proven(inside)).toEqual(new Set());
  // Nothing to swap: a word under three letters is held and never proven, one no input holds is.
  const bare = wordProbe(["Jo", "Show"], { a: "Jo" });
  expect(bare?.restore("Jo show")).toBe("Jo show");
  expect(bare?.proven({ a: "Jo" })).toEqual(new Set(["show"]));
});

// The hooks file says "... the others still run. Daily jobs run in production ...".
const said = "still run. Daily jobs";

test("a whole name made of the engine's own words across a full stop passes (T4982)", async () => {
  const person = "Run Daily";
  // Neither word is in the inputs, one is inside another word, or one is a word of the copy.
  for (const description of ["A shop.", "A shop with a brunch.", "A shop with daily deals."]) {
    expect(await built({ description }, undefined, person), description).not.toThrow();
    // The draft's own check, on the files as the build hands them over.
    const context = await held(person);
    const files = replaceWebsitePersonalFiles(sources({ description }), context);
    expect(draftedIdentityProblem(files, context), description).toBeUndefined();
  }
});

test("a whole name with an inserted word in it, or in a changed file, still stops", async () => {
  const person = "Run Daily";
  const stops = "source contact details";
  // A part of it among the app's own names; the whole of it is replaced before anything is compiled.
  for (const change of [
    { field: "daily" },
    { choice: "daily" },
    { page: "daily" },
    { field: "run" },
  ])
    expect(await built(change, undefined, person), JSON.stringify(change)).toThrow(stops);
  // The same words in a file that is not the compiler's exact output, the comment's own included.
  const file = "src/generated/hooks.ts";
  for (const added of [
    { file, text: "\n" },
    { file, text: "\n// Run Daily\n" },
    { file, for: said, text: "still run. Daily  jobs" },
    { file, for: said, text: "still Run Daily jobs" },
  ])
    expect(await built({}, added, person), JSON.stringify(added)).toThrow(stops);
  for (const text of ["\n// a@example.test\n", "\n// +358 18 12345\n"])
    expect(await built({}, { file, text }, "Ada Quill"), text).toThrow(stops);
});

test("a whole name of one inserted word and one of the engine's still stops", async () => {
  // "Rose" alone is an ordinary word and may stand; Ask's file reads the field as row.rose.
  expect(await built({ field: "rose" }, undefined, "Rose Quill")).not.toThrow();
  expect(await built({ field: "rose" }, undefined, "Row Rose")).toThrow("source contact details");
  // The same name passes where neither word was inserted.
  expect(await built({}, undefined, "Row Rose")).not.toThrow();
});

// "com" of an address is in the key `incoming`, where the compiler takes no stand-in: it is
// checked as ever, and the engine's own words are still told apart ("its own mark. The ...", "motion-safe:").
const breaking = ["Mark The", "Gas Safe", "Close Show"].map((name) => `${name}|a@quill.com`);

test("a held word the compiler takes no stand-in for ends no other word's proof (T5340)", async () => {
  const description = "The shop with a showroom.";
  for (const people of breaking) {
    expect(await built({ description }, undefined, people), people).not.toThrow();
    const context = await held(people);
    const files = replaceWebsitePersonalFiles(sources({ description }), context);
    expect(draftedIdentityProblem(files, context), people).toBeUndefined();
  }
});

test("beside such a word, a name in the draft or in a changed file still stops (T5340)", async () => {
  const stops = "source contact details";
  const description = "The shop with a showroom.";
  for (const people of breaking) {
    const [, first, last] = /^(\w+) (\w+)/.exec(people) ?? [];
    // "Mark" and "The" alone may stand, with such an address or without: ordinary words.
    for (const word of first === "Mark" ? [] : [first, last].map((w) => String(w).toLowerCase()))
      for (const change of [{ field: word }, { choice: word }, { page: word }])
        expect(
          await built({ description, ...change }, undefined, people),
          JSON.stringify(change),
        ).toThrow(stops);
    const file = "src/generated/hooks.ts";
    for (const text of [`\n// ${first} ${last}\n`, "\n// a@quill.com\n"])
      expect(await built({ description }, { file, text }, people), text).toThrow(stops);
  }
});

test("the draft's check says which kind of place stopped it (T5341)", async () => {
  // "Row Rose" stops where Ask's file reads the field as row.rose: a word of it is the draft's.
  const rose = await held("Row Rose");
  expect(draftedIdentityProblem(sources({ field: "rose" }), rose)).toMatch(
    /^The drafted app names a kind of record/,
  );
  for (const change of [{ field: "showId" }, { choice: "show" }, { page: "show" }])
    expect(draftedIdentityProblem(sources(change), await held()), JSON.stringify(change)).toMatch(
      /^The drafted app names/,
    );
  // The hooks file's own "Daily jobs": beside a field called job its origin is unsure, so it stops,
  // and no name of the draft is to blame.
  const said = draftedIdentityProblem(sources({ field: "job" }), await held("Daily Jobs"));
  expect(said).toMatch(/^Words in a generated file \(src\/generated\/hooks\.ts\) match a name/);
  expect(said).not.toMatch(/daily|jobs/i);
});

test("a word left unswapped is never proven", () => {
  const inputs = { incoming: "a showroom" };
  const probe = wordProbe(["Com", "Show", "Mark"], inputs, (word) =>
    word === "com" ? "none" : "all",
  );
  if (!probe) throw new Error("no probe");
  const probed = probe.copy(inputs);
  expect(Object.keys(probed)).toEqual(["incoming"]);
  expect(probe.proven(probed)).toEqual(new Set(["show", "mark"]));
  expect(probe.ownWords(probed)("Com")).toBe(false);
});

test("a word may stay inside a longer word of a key, and is still found anywhere else", () => {
  const left = (inputs: unknown) => {
    const probe = wordProbe(["The", "Mark"], inputs, () => "not-in-keys");
    if (!probe) throw new Error("no probe");
    // As a stand-in would be looked for: what the copy still holds, in the inputs as they were.
    const probed = probe.copy(inputs);
    return {
      keys: Object.keys(probed as object),
      proven: probe.proven(probed),
      as: probe.proven(inputs),
    };
  };
  for (const key of ["theme", "themes", "other", "bookmark", "marked"]) {
    const { keys, proven, as } = left({ [key]: "x" });
    expect(keys, key).toEqual([key]);
    expect(proven, key).toEqual(new Set(["the", "mark"]));
    expect(as, key).toEqual(new Set(["the", "mark"]));
  }
  // The word itself, a plural, a part of a name run together, and any value: swapped, and held.
  for (const inputs of [
    { mark: "x" },
    { marks: "x" },
    { markId: "x" },
    { bookMark: "x" },
    { a_mark: "x" },
    { MARKER: "x" },
    { a: "bookmark" },
    { a: ["marked"] },
    { a: new Map([["bookmark", 1]]) },
    { a: new Set(["bookmark"]) },
  ]) {
    const { keys, proven, as } = left(inputs);
    expect(JSON.stringify(keys).toLowerCase(), JSON.stringify(inputs)).not.toContain("mark");
    expect(proven.has("mark"), JSON.stringify(inputs)).toBe(true);
    expect(as.has("mark"), JSON.stringify(inputs)).toBe(false);
  }
});

test("only plain words the engine wrote are its own, each of them", () => {
  const own = (words: string[], inputs: unknown) => {
    const probe = wordProbe(words, inputs);
    if (!probe) throw new Error("no probe");
    const probed = probe.copy(inputs);
    return { is: probe.ownWords(probed), written: probe.copy };
  };
  const none = own(["Run", "Daily"], { a: "A shop." }).is;
  for (const text of ["run. Daily", "Run Daily", "run_daily", "run - daily", "runDaily", "daily"])
    expect(none(text), text).toBe(true);
  // In one word, in capitals, with anything else in it, or not a held word at all.
  for (const text of [
    "rundaily",
    "RUN daily",
    "run&nbsp;daily",
    "run, daily",
    "run 1",
    "run fast",
    "",
  ])
    expect(none(text), text).toBe(false);
  // The engine's "run" beside an inserted "daily": what the compiler wrote of it is a stand-in.
  const mixed = own(["Run", "Daily"], { field: "daily" });
  expect(mixed.is(`run. ${mixed.written("Daily")}`)).toBe(false);
  expect(mixed.is(`run${mixed.written("Daily")}`)).toBe(false);
  // Two names run together are not the one word they spell.
  expect(own(["Showing", "Daily"], { field: "show_ing" }).is("ShowIng. Daily")).toBe(false);
  // A plural the compiler may have made of an input, and a short word an input holds.
  expect(own(["Stories", "Daily"], { model: "Story" }).is("stories. Daily")).toBe(false);
  expect(own(["Boxes", "Daily"], { model: "Box" }).is("boxes. Daily")).toBe(false);
  expect(own(["Runs", "Daily"], { model: "Run" }).is("runs. Daily")).toBe(false);
  expect(own(["Jo", "Daily"], { a: "job" }).is("jo. Daily")).toBe(false);
});

/** What stops in a text, by the matcher the build uses for whole names; `spare` as it is asked. */
function matcher(...held: [SitePersonalKind, string][]) {
  const replace = sitePersonalReplacer(
    {
      version: 1,
      key: "k",
      entries: held.map(([kind, original], i) => ({
        id: `${kind}-${i}`,
        kind,
        ordinal: i,
        original,
        replacement: `[${i}]`,
      })),
      handles: [],
    },
    { context: "code" },
  );
  return (text: string, spare: (stretch: string) => boolean) => {
    const asked: string[] = [];
    const out = replace(text, (start, end) => {
      asked.push(text.slice(start, end));
      return spare(text.slice(start, end));
    });
    return { asked, out };
  };
}

test("only a whole name can be spared: no address, number, street or business is ever asked about", () => {
  const always = () => true;
  for (const [kind, held] of [
    ["email", "run@example.test"],
    ["phone", "+358 18 12345"],
    ["address", "Daily Street 4"],
    ["identity", "Run-Daily"],
  ] as const) {
    const { asked, out } = matcher([kind, held])(`the others still ${held} here`, always);
    expect(asked, kind).toEqual([]);
    expect(out, kind).toBe("the others still [0] here");
  }
  const name = matcher(["name", "Run Daily"])("the others still run. Daily jobs", always);
  expect(name).toEqual({ asked: ["run. Daily"], out: "the others still run. Daily jobs" });
});

test("a name is asked about by its place in the text itself, also after encoded text", () => {
  const find = matcher(["name", "Run Daily"]);
  const before = "caf\u00e9 &amp; &#x41;b %20 \u{1f600} e\u0301 ";
  expect(find(`${before}run. Daily jobs`, () => true).asked).toEqual(["run. Daily"]);
  // An encoded spelling is found, asked about as it stands, and is no plain word.
  const probe = wordProbe(["Run", "Daily"], {});
  const own = probe?.ownWords({}) ?? (() => true);
  for (const spelled of ["run&nbsp;Daily", "&#82;un Daily", "run%20Daily"]) {
    const { asked, out } = find(`still ${spelled} jobs`, own);
    expect(asked, spelled).toEqual([spelled]);
    expect(out, spelled).toBe("still [0] jobs");
  }
});

test("a spared name hides no other: the one it overlaps, and the one after it, still stop", () => {
  // As if "jobs" were inserted, and the other two the engine's.
  const own = (stretch: string) => !/jobs/i.test(stretch);
  const both = matcher(["name", "Run Daily"], ["name", "Daily Jobs"]);
  expect(both("still run. Daily jobs in", own).out).toBe("still run. [1] in");
  // The longer of two at one place is asked about, and stops for its inserted word.
  const longer = matcher(["name", "Run Daily"], ["name", "Run Daily Jobs"]);
  expect(longer("still run. Daily jobs in", own).out).toBe("still [1] in");
  expect(both("run. Daily and run. Daily jobs", own).out).toBe("run. Daily and run. [1]");
});

test("a held word among the draft's names is not blamed for a stop it does not cause (T3985)", async () => {
  const context = await held("Mark The|a@quill.com");
  // "Mark" is held and is a field of the draft; the mail address in the description is what stops.
  const draft = sources({ field: "mark", description: "Write to a@quill.com." });
  const said = draftedIdentityProblem(draft, context);
  expect(said).toMatch(/^Words in an app source file \(smithable\.yml\) match a name/);
  expect(said).not.toMatch(/drafted app names|quill|mark/i);
});

/** One hand-written file, checked as a build checks it; returns what the stop says. */
async function stopped(file: string, text: string) {
  const context = await held("Torvald Lindgren");
  const dir = tempDir("website-stop-said-");
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
  try {
    replaceWebsitePersonalArtifacts(dir, context);
  } catch (error) {
    return (error as Error).message;
  }
  return "";
}

test("a stop says its kind and a path only where the path holds nothing of the site (T3985)", async () => {
  const named = 'export const who = "Torvald Lindgren";\n';
  expect(await stopped("src/other.ts", named)).toContain("source contact details (src/other.ts)");
  for (const file of ["src/torvald.ts", "src/routes/torvaldBookings.ts", "src/lindgren/a.ts"]) {
    const said = await stopped(file, named);
    expect(said, file).toContain("source contact details (in a file whose path is not shown)");
    expect(said, file).not.toMatch(/torvald|lindgren/i);
  }
  const link = await stopped("src/other.ts", 'export const go = "mailto:x@elsewhere.test";\n');
  expect(link).toContain("holds a contact or map link");
  expect(link).toContain("(src/other.ts)");
  expect(link).not.toMatch(/source contact details|elsewhere/);
});
