// T3983: the engine's own "show" is told from an inserted one, occurrence by occurrence.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import { expect, test } from "vitest";
import { cardFiles } from "./card.js";
import { extractImageContexts } from "./image-context.js";
import { templateKitRevision } from "./maintenance.js";
import { extractSiteFacts } from "./site-facts.js";
import { projectSitePersonal } from "./site-personal.js";
import { tempDir } from "./test-dir.js";
import { loadSpec } from "./validate.js";
import { VERSION } from "./version.js";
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

/** A site with a person whose two names are words the engine writes itself. */
async function held() {
  const html = `<meta property="og:site_name" content="Jane Doe"><script type="application/ld+json">[{"@type":"Person","name":"Close Show"},{"@type":"LocalBusiness","name":"Jane Doe","url":"${address}","telephone":"+3581812345","email":"a@example.test"}]</script><a href="tel:+3581812345">Call</a><a href="mailto:a@example.test">Mail</a>`;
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
  expect(context.personalMap.entries.some((e) => e.original === "Close Show")).toBe(true);
  return context;
}

type Plain = Record<"field" | "choice" | "page" | "description", string>;
const plain: Plain = { field: "note", choice: "open", page: "services", description: "A shop." };

function sources(change: Partial<Plain>): Record<string, string> {
  const v = { ...plain, ...change };
  return {
    "smithable.yml": `smithable: 0.1
app: { name: Shop, description: ${v.description} }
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
async function built(change: Partial<Plain>, added?: { file: string; text: string }) {
  const context = await held();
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
    smithableVersion: VERSION,
    kitRevision: templateKitRevision,
    auth,
    cardFiles: cardFiles(dir, content ?? {}),
    ...(content ? { content } : {}),
    ...(ux ? { ux } : {}),
  }))
    write(file.path, file.content);
  // Ask's server file is where this first stopped.
  expect(readFileSync(join(dir, "src/generated/ask.server.ts"), "utf8")).toMatch(/\bshow\b/i);
  if (added) write(added.file, readFileSync(join(dir, added.file), "utf8") + added.text);
  return () => replaceWebsitePersonalArtifacts(dir, context, true);
}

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
  // Nothing to swap: a word under three letters, or one no input holds.
  expect(wordProbe(["Jo", "Show"], { a: "Jo" })).toBeUndefined();
});
