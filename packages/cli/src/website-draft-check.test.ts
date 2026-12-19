// A website's draft is checked for what the build's last check would stop, before the paid steps after it
// (T3679). The model is a fixture at the one place every call goes through, and each of its answers is counted:
// the site's reading, the privacy boundary, the drafting and its checks run as they do for anyone.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test, vi } from "vitest";
import { create } from "./new.js";
import { extractSiteFacts } from "./site-facts.js";
import { projectSitePersonal } from "./site-personal.js";
import { tempDir } from "./test-dir.js";
import { digest, parseWebsiteInput } from "./website-input.js";

const state = vi.hoisted(() => ({
  /** What each call was for: the draft's operations, or anything after it. */
  calls: [] as string[],
  /** The name the model gives the app's one kind of record. */
  model: "Lesson",
}));
vi.mock("./ask.js", async (original) => ({
  ...(await original<object>()),
  providersFor: () => [
    {
      name: "fixture",
      tier: "local",
      location: "local",
      price: { input: 0, output: 0 },
      async complete(request: { system?: string; user?: string }) {
        const drafting = /^Operations:/m.test(request.system ?? "");
        state.calls.push(drafting ? "draft" : "after");
        const answer = drafting
          ? {
              operations: [
                { op: "setApp", args: { name: "Frame Workshop" } },
                { op: "addLandingPage", args: { page: "home", route: "/", public: true } },
                { op: "addModel", args: { model: state.model, fields: { name: "string!" } } },
                { op: "addDataPage", args: { page: "records", models: [state.model] } },
              ],
            }
          : {};
        return { text: JSON.stringify(answer), model: "fixture", inputTokens: 1, outputTokens: 1 };
      },
    },
  ],
}));
// The scratch app is the compiler's own output, written without its tools or packages, so the build's last
// check reads what it reads for anyone.
vi.mock("./generate.js", async (original) => ({
  ...(await original<object>()),
  generate: async (dir: string) => {
    const { loadSpec } = await import("./validate.js");
    const { generateApp } = await import("@smithable/adapter-tanstack");
    const { cardFiles } = await import("./card.js");
    const { templateKitRevision } = await import("./maintenance.js");
    const { VERSION } = await import("./version.js");
    const { ir, auth, content, ux } = loadSpec(dir, { out: () => {}, err: () => {} });
    if (!ir || !auth) return 1;
    for (const file of generateApp(ir, {
      smithableVersion: VERSION,
      kitRevision: templateKitRevision,
      auth,
      cardFiles: cardFiles(dir, content ?? {}),
      ...(content ? { content } : {}),
      ...(ux ? { ux } : {}),
    })) {
      mkdirSync(dirname(join(dir, file.path)), { recursive: true });
      writeFileSync(join(dir, file.path), file.content);
    }
    return 0;
  },
}));
vi.mock("./io.js", async (original) => {
  const real = await original<typeof import("./io.js")>();
  return {
    ...real,
    exec: (...options: Parameters<typeof real.exec>) =>
      options[0] === "pnpm" && options[1].join(" ") === "exec tsx src/db/seed.ts"
        ? 0
        : real.exec(...options),
  };
});

/** A framing workshop's site with one person on it, Torvald Lindgren. */
function site() {
  const html =
    '<meta property="og:site_name" content="Frame Workshop"><script type="application/ld+json">{"@type":"Person","name":"Torvald Lindgren"}</script><h1>Picture framing</h1><p>We frame and mount prints for local exhibitions.</p><a href="tel:+3581812345">Call</a>';
  const url = "https://business.example/";
  const text = "We frame and mount prints for local exhibitions.";
  const facts = extractSiteFacts(html, url);
  const sourceCorpus = { version: 1 as const, pages: [{ id: "p1", text, sha256: digest(text) }] };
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

async function make(model: string) {
  state.calls = [];
  state.model = model;
  const dir = join(tempDir("website-draft-check-"), "app");
  mkdirSync(dir);
  const said: string[] = [];
  const code = await create(
    dir,
    { out: (text) => said.push(text), err: (text) => said.push(text) },
    "barbers",
    {
      websiteInput: site(),
      yes: true,
      admin: "owner@example.test",
      pictureData: false,
    },
  );
  return { code, dir, said: said.join(""), calls: [...state.calls] };
}

test("a draft named after the site's person stops before anything more is paid for; an ordinary one goes on (T3679)", async () => {
  expect(site().personalMap?.entries.map((entry) => entry.original)).toContain("Torvald Lindgren");
  const plain = await make("Lesson");
  expect(plain.said).not.toContain("The drafted app names");
  expect(plain.code, plain.said).toBe(0);
  expect(plain.calls[0]).toBe("draft");
  // The example records are asked for after the draft: the calls the check saves.
  expect(plain.calls).toContain("after");
  expect(existsSync(join(plain.dir, "smithable.yml"))).toBe(true);

  const named = await make("Torvald");
  expect(named.code).toBe(1);
  expect(named.said).toContain("The drafted app names a kind of record");
  // Only the draft was asked for, and nothing of the source is said or kept.
  const drafting = plain.calls.filter((call) => call === "draft").length;
  expect(drafting).toBeGreaterThan(0);
  expect(named.calls).toEqual(Array(drafting).fill("draft"));
  expect(plain.calls.length).toBeGreaterThan(1);
  expect(named.said).not.toMatch(/Torvald|Lindgren|3581812345/);
  expect(existsSync(join(named.dir, "smithable.yml"))).toBe(false);
});
